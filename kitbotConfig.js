// Konfiguracja kitbota (kitbot.json). Plik jest tak samo wrażliwy jak policy.json:
// zawiera listę osób uprawnionych do kitów. Trzymaj go poza zasięgiem panelu (chmod 444, root).
import fs from "node:fs";

const NICK = /^[A-Za-z0-9_]{1,16}$/;
const KIT = /^[A-Za-z0-9_-]{1,32}$/;

export const DEFAULT_PATTERNS = [
  String.raw`^<(?<nick>\w{1,16})>\s+(?<msg>.+)$`,                 // czat publiczny: <Nick> wiadomość
  String.raw`^(?<nick>\w{1,16}) whispers(?: to you)?:\s*(?<msg>.+)$`, // whisper w stylu vanilla
  String.raw`^\[(?<nick>\w{1,16}) -> me\]\s*(?<msg>.+)$`,         // whisper w stylu [Nick -> me]
];

const DEFAULT_MESSAGES = {
  queued: "You are in the kit queue (#{pos}).",
  sent: "Sent /tpa - accept it with /tpy within {sec}s.",
  timeout: "Time is up, the /tpa expired. Request again with the kit command.",
  failed: "Something went wrong, please try again.",
  unknown: "Unknown kit. Available: {kits}",
};

const num = (v, d, name, min = 0) => {
  if (v === undefined) return d;
  if (!Number.isFinite(v) || v < min) throw new Error(`kitbot: ${name} musi być liczbą >= ${min}`);
  return v;
};
const toPos = (v, name) => {
  if (!v || ![v.x, v.y, v.z].every(Number.isFinite)) throw new Error(`kitbot: ${name} wymaga {x,y,z}`);
  return { x: Math.floor(v.x), y: Math.floor(v.y), z: Math.floor(v.z) };
};

export function normalizeKitbotConfig(raw) {
  if (!raw || raw.enabled === false) return null;

  const kits = new Map();
  for (const [name, k] of Object.entries(raw.kits ?? {})) {
    if (!KIT.test(name)) throw new Error(`kitbot: zła nazwa kitu "${name}"`);
    const plate = toPos(k.plate, `kits.${name}.plate`);
    const stepOff = k.stepOff ? toPos(k.stepOff, `kits.${name}.stepOff`) : { ...plate, x: plate.x + 1 };
    kits.set(name.toLowerCase(), { name, plate, stepOff });
  }
  if (!kits.size) throw new Error("kitbot: brak kitów w configu");

  const whitelist = new Map();
  for (const e of raw.whitelist ?? []) {
    const nick = typeof e === "string" ? e : e?.nick;
    if (!NICK.test(nick ?? "")) throw new Error(`kitbot: zły nick na liście: ${nick}`);
    const max = typeof e === "object" && e.max !== undefined ? e.max : 1; // domyślnie 1 kit na raz
    if (!Number.isInteger(max) || max < 1 || max > 50) throw new Error(`kitbot: max dla ${nick} musi być liczbą całkowitą 1-50`);
    whitelist.set(nick.toLowerCase(), { nick, max });
  }

  const t = raw.timing ?? {};
  const patterns = (raw.chat?.patterns ?? DEFAULT_PATTERNS).map((src) => {
    const re = new RegExp(src, "i");
    if (!src.includes("?<nick>") || !src.includes("?<msg>")) throw new Error(`kitbot: wzorzec czatu wymaga grup (?<nick>) i (?<msg>): ${src}`);
    return re;
  });

  return {
    kits, whitelist,
    cleaning: { zone: toPos(raw.cleaning?.zone, "cleaning.zone"), holdMs: num(raw.cleaning?.holdMs, 1000, "cleaning.holdMs") },
    timing: {
      plateWaitMs: num(t.plateWaitMs, 3000, "plateWaitMs"),            // czekanie na płytce
      repeatWaitMs: num(t.repeatWaitMs, 1000, "repeatWaitMs"),         // przerwa po zejściu z płytki przy wielu kitach
      tpyTimeoutMs: num(t.tpyTimeoutMs, 60_000, "tpyTimeoutMs"),       // czas gracza na /tpy
      tpaCooldownMs: num(t.tpaCooldownMs, 15_000, "tpaCooldownMs"),    // cooldown /tpa na serwerze (SPRAWDŹ na 6b6t)
      killAfterTeleportMs: num(t.killAfterTeleportMs, 5000, "killAfterTeleportMs"), // po teleporcie: czekaj aż gracz zabije bota, potem /kill
      respawnTimeoutMs: num(t.respawnTimeoutMs, 25_000, "respawnTimeoutMs"),
      teleportMinDistance: num(t.teleportMinDistance, 10, "teleportMinDistance"),
    },
    chat: { commandPrefix: raw.chat?.commandPrefix ?? "-kit", patterns },
    queueMax: num(raw.queueMax, 20, "queueMax", 1),
    notify: raw.notify !== false,
    messages: { ...DEFAULT_MESSAGES, ...(raw.messages ?? {}) },
  };
}

export function loadKitbotConfig(path) {
  if (!fs.existsSync(path)) return null;
  if (fs.statSync(path).mode & 0o022) console.warn(`[kitbot] UWAGA: ${path} jest zapisywalny przez grupę/innych (chmod 444).`);
  return normalizeKitbotConfig(JSON.parse(fs.readFileSync(path, "utf8")));
}
