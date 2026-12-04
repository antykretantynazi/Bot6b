// Worker bota (Mineflayer). Każda akcja z panelu przechodzi przez guard.authorize().
import { parentPort, workerData } from "node:worker_threads";
import mineflayer from "mineflayer";
import { loadPolicy, authorize } from "./guard.js";
import { extractCaptchaLink, safeLink } from "./captchaLink.js";
import { createLobby, makeReadyMatcher } from "./lobby.js";

const { bot: cfg, policyPath } = workerData;
const policy = loadPolicy(policyPath);
const post = (m) => parentPort.postMessage(m);
const log = (line) => post({ t: "log", line: String(line).slice(0, 500) });

// Dopasuj do realnego komunikatu serwera! Pierwsza grupa = nick.
const TP_REQUEST = new RegExp(process.env.TP_REQUEST_REGEX ?? "^(\\w{1,16}) (?:wants to teleport to you|has requested to teleport to you)", "i");
// Link captcha z CZATU akceptujemy tylko z zaufanych hostów (CAPTCHA_LINK_HOSTS=host1,host2).
const LINK_HOSTS = (process.env.CAPTCHA_LINK_HOSTS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);

const pw = process.env[`BOT_${cfg.name.toUpperCase().replace(/[^A-Z0-9]/g, "_")}_PASSWORD`];
if (!pw) { log(`Brak hasła BOT_${cfg.name.toUpperCase()}_PASSWORD w .env`); post({ t: "fatal" }); process.exit(1); }

const REGISTER_EMAIL = (process.env.REGISTER_EMAIL ?? "").trim();   // opcjonalnie: /register <email> <email>
const isMainServerMsg = makeReadyMatcher(process.env.READY_CHAT_REGEX || undefined);
const MAIN_DIFFICULTY = (process.env.MAIN_SERVER_DIFFICULTY ?? "hard").toLowerCase();
const num = (k, d) => (Number.isFinite(Number(process.env[k])) && process.env[k] ? Number(process.env[k]) : d);

let loggedIn = false;
let linkSent = false;
let registerSent = false;
let loginSent = false;

const bot = mineflayer.createBot({ host: cfg.host, port: cfg.port, username: cfg.username, auth: "offline", hideErrors: false });

function status() {
  const e = bot.entity;
  post({
    t: "status", online: !!e, ready: lobby.isReady, hp: bot.health ?? null, food: bot.food ?? null,
    pos: e ? { x: +e.position.x.toFixed(1), y: +e.position.y.toFixed(1), z: +e.position.z.toFixed(1) } : null,
    loggedIn,
  });
}
const lobby = createLobby({
  bot, log,
  onReady: () => { status(); startKitbot(); },
  opts: {
    pass1Ms: num("LOBBY_PASS1_MS", 12_000), pass2Ms: num("LOBBY_PASS2_MS", 12_000),
    pauseMs: num("LOBBY_PAUSE_MS", 3_000), startDelayMs: num("LOBBY_START_DELAY_MS", 10_000),
  },
});
const statusTimer = setInterval(status, 2000);

function startKitbot() {
  // TODO: tutaj uruchom logikę kitbota/stasha z repo (scanner skrzyń, dostawy) - bot jest już na głównym serwerze
  log("[kit] bot gotowy na głównym serwerze");
}

function sendLink(link, source) {
  if (linkSent || !link.url) return;
  linkSent = true;
  log(`[captcha] link z ${source}: ${link.host}`);
  post({ t: "captcha-link", url: link.url, host: link.host, hint: link.hint });
}

// Ekran z linkiem captcha = rozłączenie (kick) przy wejściu / gdy captcha wymagana.
function onKick(reason) {
  const link = extractCaptchaLink(reason);
  log(`kicked: ${link.hint}`);
  sendLink(link, "kick");
}
bot.on("kicked", onKick);
bot._client.on("disconnect", (p) => onKick(p?.reason ?? p));      // faza login
bot._client.on("kick_disconnect", (p) => onKick(p?.reason ?? p)); // faza play

bot.on("spawn", () => {
  log("spawn"); status();
  if (REGISTER_EMAIL && !registerSent) {
    registerSent = true;
    setTimeout(() => { try { bot.chat(`/register ${REGISTER_EMAIL} ${REGISTER_EMAIL}`); log("wysłano /register"); } catch { registerSent = false; } }, 1000);
  }
  if (!loginSent) {
    loginSent = true;
    setTimeout(() => { try { bot.chat(`/login ${pw}`); log("wysłano /login"); } catch { loginSent = false; } }, 1000);
  }
});

// Główny serwer = respawn ze światem o oczekiwanej trudności (domyślnie hard)
bot.on("respawn", () => {
  if (String(bot.game?.difficulty).toLowerCase() === MAIN_DIFFICULTY) lobby.markReady("respawn");
});
bot.on("death", () => { log("bot zginął, respawn"); try { bot.respawn(); } catch (e) { log(`respawn nieudany: ${e.message}`); } });

bot.on("messagestr", (msg) => {
  log(msg);

  if (isMainServerMsg(msg)) lobby.markReady("czat: playing on worker");

  if (!loggedIn && /you are now logged in|successful(ly)? logged|zalogowano/i.test(msg)) {
    loggedIn = true; log("zalogowano");
    lobby.scheduleStart("potwierdzenie logowania");
  }

  // link captcha z czatu: tylko jeśli host jest na liście zaufanych
  if (LINK_HOSTS.length && /captcha/i.test(msg)) {
    const link = extractCaptchaLink(msg);
    if (link.url && LINK_HOSTS.includes(new URL(safeLink(link.url)).hostname.toLowerCase())) sendLink(link, "czat");
  }

  // auto-akceptacja teleportu TYLKO od nicków z polityki
  const m = TP_REQUEST.exec(msg);
  if (m) {
    const r = authorize({ type: "tpAccept", nick: m[1] }, policy);
    if (r.ok) bot.chat(r.command);
    else log(`[guard] odrzucono TP od ${m[1]}: ${r.reason}`);
  }
});

async function deliverKit(a) {
  // TODO: podłącz istniejącą logikę dostawy kitów/stashy z repo eksses/minecraft-kit-bot
  log(`[kit] zlecono ${a.kit} -> ${a.nick} (podłącz logikę dostawy)`);
}

parentPort.on("message", async (m) => {
  const reply = (ok, detail) => m.reqId && post({ t: "result", reqId: m.reqId, ok, detail });

  if (m.t === "stop") { clearInterval(statusTimer); lobby.stop(); try { bot.quit(); } catch {} setTimeout(() => process.exit(0), 500); return; }

  if (m.t === "action") {
    const r = authorize(m.action, policy);
    if (!r.ok) { log(`[guard] odmowa: ${r.reason}`); return reply(false, r.reason); }
    if (r.command) bot.chat(r.command);
    if (m.action.type === "kitDeliver") await deliverKit(m.action);
    return reply(true, r.command ?? m.action.type);
  }
});

bot.on("error", (e) => log(`error: ${e.message}`));
bot.on("end", (why) => { clearInterval(statusTimer); lobby.stop(); post({ t: "ended", why: String(why) }); setTimeout(() => process.exit(0), 200); });
