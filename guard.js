// actionGuard.js
// Warstwa autoryzacji akcji bota. Działa W WORKERZE BOTA, nie w panelu.
// Panel wysyła tylko STRUKTURALNE akcje ({type, nick, ...}), nigdy surowy czat.
// Polityka (listy nicków itd.) jest w pliku na dysku, którego API panelu
// nie potrafi zmienić. Zmiana = edycja pliku przez SSH + restart.

import fs from "node:fs";

const MC_NICK = /^[A-Za-z0-9_]{1,16}$/; // brak spacji / newline => brak command injection
const MSG_MAX = 200;
const KIT_NAME = /^[A-Za-z0-9_-]{1,32}$/;

function deepFreeze(o) {
  Object.values(o).forEach((v) => typeof v === "object" && v !== null && deepFreeze(v));
  return Object.freeze(o);
}

export function loadPolicy(path) {
  const st = fs.statSync(path);
  // ostrzeż, gdy plik jest zapisywalny przez grupę/innych
  if (st.mode & 0o022) {
    console.warn(`[guard] UWAGA: ${path} jest zapisywalny przez grupę/innych. chmod 444 + chown root.`);
  }
  const raw = JSON.parse(fs.readFileSync(path, "utf8"));
  const lc = (arr = []) => arr.map((n) => {
    if (!MC_NICK.test(n)) throw new Error(`Zły nick w polityce: ${n}`);
    return n.toLowerCase();
  });
  return deepFreeze({
    tpAccept: { nicks: lc(raw.tpAccept?.nicks), perMinute: raw.tpAccept?.perMinute ?? 6 },
    tpaSend: { perMinute: raw.tpaSend?.perMinute ?? 6 }, // /tpa do dowolnego nicku (nie krytyczne), tylko rate limit
    kitDeliver: {
      nicks: lc(raw.kitDeliver?.nicks),
      kits: raw.kitDeliver?.kits ?? [],
      perMinute: raw.kitDeliver?.perMinute ?? 3,
    },
    msg: { perMinute: raw.msg?.perMinute ?? 10 }, // /msg: dowolny nick i treść, tylko rate limit
    control: { allowRestart: raw.control?.allowRestart ?? true },
  });
}

// proste okno czasowe: max N akcji / minutę na typ akcji
const hits = new Map();
export const _resetRateLimits = () => hits.clear(); // tylko do testów
function rateOk(key, perMinute, now = Date.now()) {
  const arr = (hits.get(key) ?? []).filter((t) => now - t < 60_000);
  if (arr.length >= perMinute) { hits.set(key, arr); return false; }
  arr.push(now); hits.set(key, arr);
  return true;
}

const deny = (reason) => ({ ok: false, reason });

/**
 * Zwraca {ok:true, command?} albo {ok:false, reason}.
 * `command` budujemy SAMI z zwalidowanych pól, nigdy z surowego tekstu od panelu.
 */
export function authorize(action, policy) {
  if (!action || typeof action.type !== "string") return deny("brak typu akcji");

  switch (action.type) {
    case "tpAccept": { // bot akceptuje teleport TYLKO od nicków z listy
      if (!MC_NICK.test(action.nick ?? "")) return deny("zły nick");
      if (!policy.tpAccept.nicks.includes(action.nick.toLowerCase()))
        return deny(`nick ${action.nick} poza listą tpAccept`);
      if (!rateOk("tpAccept", policy.tpAccept.perMinute)) return deny("rate limit");
      return { ok: true, command: `/tpy ${action.nick}` };
    }
    case "tpaSend": { // wysyłanie /tpa: dowolny poprawny nick, bez allowlisty
      if (!MC_NICK.test(action.nick ?? "")) return deny("zły nick");
      if (!rateOk("tpaSend", policy.tpaSend.perMinute)) return deny("rate limit");
      return { ok: true, command: `/tpa ${action.nick}` };
    }
    case "msg": { // /msg <dowolny nick> <dowolna treść>: komenda stała, treść tylko jako argument
      if (!MC_NICK.test(action.nick ?? "")) return deny("zły nick");
      const t = action.text;
      if (typeof t !== "string" || t.trim().length === 0 || t.length > MSG_MAX) return deny(`treść: 1-${MSG_MAX} znaków`);
      if (/[\u0000-\u001f\u007f]/.test(t)) return deny("treść zawiera znaki sterujące (np. nowa linia)");
      if (!rateOk("msg", policy.msg.perMinute)) return deny("rate limit");
      return { ok: true, command: `/msg ${action.nick} ${t.trim()}` };
    }
    case "kitDeliver": { // dostawa kitu tylko do nicków z listy i tylko znane kity
      if (!MC_NICK.test(action.nick ?? "")) return deny("zły nick");
      if (!KIT_NAME.test(action.kit ?? "")) return deny("zła nazwa kitu");
      if (!policy.kitDeliver.nicks.includes(action.nick.toLowerCase()))
        return deny(`nick ${action.nick} poza listą kitDeliver`);
      if (!policy.kitDeliver.kits.includes(action.kit)) return deny("kit poza listą");
      if (!rateOk("kitDeliver", policy.kitDeliver.perMinute)) return deny("rate limit");
      return { ok: true, command: null }; // dostawę wykonuje istniejąca logika bota
    }
    case "start":
    case "stop":
      return { ok: true, command: null };
    case "restart":
      return policy.control.allowRestart ? { ok: true, command: null } : deny("restart wyłączony");
    default:
      // brak "chat", "raw", "wlistAdd", "op" itd. => domyślnie ODMOWA
      return deny(`nieznana/niedozwolona akcja: ${action.type}`);
  }
}

// Użycie przy automatycznym przyjmowaniu teleportów (czat: "X wants to teleport to you")
export function shouldAcceptTp(nick, policy) {
  return authorize({ type: "tpAccept", nick }, policy).ok;
}
