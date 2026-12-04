import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { createNodeWebSocket } from "@hono/node-ws";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { config } from "./config.js";
import { makeAuth, makeLoginLimiter } from "./auth.js";
import { openDb } from "./db.js";
import { makeManager } from "./botManager.js";
import { loadPolicy } from "./guard.js";
import { parsePanelCommand } from "./commandParser.js";

loadPolicy(config.policyPath); // fail-fast: zła/brakująca polityka = brak startu

const db = openDb(config.dbPath);
const auth = makeAuth(config);
const limiter = makeLoginLimiter();
const manager = makeManager({ policyPath: config.policyPath });
for (const b of db.bots.all()) manager.register(b);

const app = new Hono();
const { injectWebSocket, upgradeWebSocket } = createNodeWebSocket({ app });

const clientIp = (c) => (c.req.header("x-forwarded-for") ?? "local").split(",").pop().trim();
const NAME = /^[a-z0-9_]{1,16}$/;
const NICK = /^[A-Za-z0-9_]{3,16}$/;
const HOSTNAME = /^[A-Za-z0-9.-]{1,253}$/;

// --- nagłówki bezpieczeństwa (Caddy dodaje swoje; tu druga warstwa) ---
app.use("*", async (c, next) => {
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "DENY");
  c.header("Referrer-Policy", "no-referrer");
  c.header("Cache-Control", "no-store");
});

// --- ochrona przed CSRF: Origin + nagłówek X-Requested-With dla zapisów ---
function originOk(c) {
  const origin = c.req.header("origin");
  if (!origin) return false;
  // Za Caddy backend widzi http, a przeglądarka wysyła Origin https: bierzemy X-Forwarded-Proto
  // (bezpieczne, bo słuchamy tylko na 127.0.0.1). Najpewniej ustaw PUBLIC_ORIGIN w .env.
  const proto = (c.req.header("x-forwarded-proto") ?? new URL(c.req.url).protocol.replace(":", "")).split(",")[0].trim();
  const expected = config.publicOrigin || `${proto}://${c.req.header("host")}`;
  return origin === expected;
}
app.use("/api/*", async (c, next) => {
  if (c.req.method !== "GET" && (!originOk(c) || c.req.header("x-requested-with") !== "panel"))
    return c.json({ error: "csrf" }, 403);
  await next();
});

// --- logowanie ---
app.post("/api/login", async (c) => {
  const ip = clientIp(c);
  if (limiter.blocked(ip)) return c.json({ error: "zbyt wiele prób" }, 429);
  const { user, password } = await c.req.json().catch(() => ({}));
  if (!auth.checkCredentials(user ?? "", password ?? "")) {
    limiter.fail(ip); db.audit(ip, null, "login", false);
    await new Promise((r) => setTimeout(r, 400)); // spowolnij brute-force
    return c.json({ error: "błędne dane" }, 401);
  }
  limiter.ok(ip); db.audit(ip, null, "login", true);
  setCookie(c, "sid", auth.issue(), {
    httpOnly: true, secure: config.cookieSecure, sameSite: "Strict", path: "/", maxAge: config.sessionTtlMs / 1000,
  });
  return c.json({ ok: true });
});

const requireAuth = async (c, next) => {
  if (!auth.verify(getCookie(c, "sid"))) return c.json({ error: "unauthorized" }, 401);
  await next();
};
app.post("/api/logout", requireAuth, (c) => { auth.revoke(getCookie(c, "sid")); deleteCookie(c, "sid", { path: "/" }); return c.json({ ok: true }); });
app.use("/api/*", async (c, next) => (c.req.path === "/api/login" ? next() : requireAuth(c, next)));

// --- boty ---
app.get("/api/bots", (c) => c.json(manager.list()));

app.post("/api/bots", async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const port = Number(b.port ?? 25565);
  if (!NAME.test(b.name ?? "") || !NICK.test(b.username ?? "") || !HOSTNAME.test(b.host ?? "") || !(port > 0 && port < 65536))
    return c.json({ error: "niepoprawne dane (name: a-z0-9_, username: nick MC, host, port)" }, 400);
  const key = `BOT_${b.name.toUpperCase()}_PASSWORD`;
  if (!process.env[key]) return c.json({ error: `dopisz ${key} do .env i zrestartuj backend` }, 400);
  try {
    const id = Number(db.bots.add({ name: b.name, username: b.username, host: b.host, port }));
    manager.register({ id, name: b.name, username: b.username, host: b.host, port, autostart: 0 });
    db.audit(clientIp(c), b.name, "bot:add", true);
    return c.json({ id });
  } catch { return c.json({ error: "bot o tej nazwie już istnieje" }, 409); }
});

const withBot = (fn) => async (c) => {
  const id = Number(c.req.param("id"));
  const bot = db.bots.get(id);
  return bot ? fn(c, id, bot) : c.json({ error: "brak bota" }, 404);
};

app.delete("/api/bots/:id", withBot(async (c, id, bot) => { await manager.remove(id); db.bots.del(id); db.audit(clientIp(c), bot.name, "bot:del", true); return c.json({ ok: true }); }));
for (const op of ["start", "stop", "restart"]) {
  app.post(`/api/bots/:id/${op}`, withBot(async (c, id, bot) => { await manager[op](id); db.audit(clientIp(c), bot.name, `bot:${op}`, true); return c.json({ ok: true }); }));
}
app.get("/api/bots/:id/logs", withBot((c, id) => c.json(manager.logs(id))));

// Akcja: panel wysyła tylko struktury; autoryzację robi WORKER (guard + policy.json).
app.post("/api/bots/:id/action", withBot(async (c, id, bot) => {
  const { action } = await c.req.json().catch(() => ({}));
  const r = await manager.action(id, action);
  db.audit(clientIp(c), bot.name, `action:${action?.type ?? "?"}`, r.ok, `${action?.nick ?? ""} ${r.detail ?? ""}`);
  return c.json(r, r.ok ? 200 : 403);
}));

// Pole komend: "/tpa nick" (wysyła do dowolnego), "/tpy nick" (akceptuje tylko nick z policy.json)
app.post("/api/bots/:id/command", withBot(async (c, id, bot) => {
  const { text } = await c.req.json().catch(() => ({}));
  const p = parsePanelCommand(text);
  if (!p.ok) return c.json({ ok: false, detail: p.error }, 400);
  const r = await manager.action(id, p.action);
  db.audit(clientIp(c), bot.name, `cmd:${p.action.type}`, r.ok, `${p.action.nick} ${r.detail ?? ""}`);
  return c.json(r, r.ok ? 200 : 403);
}));

app.get("/api/audit", (c) => c.json(db.auditList()));

// --- WebSocket: statusy, logi, captcha na żywo (wymaga sesji + zgodnego Origin) ---
app.get("/ws", async (c, next) => {
  if (!auth.verify(getCookie(c, "sid")) || !originOk(c)) return c.text("forbidden", 403);
  await next();
}, upgradeWebSocket(() => {
  let handler;
  return {
    onOpen(_e, ws) {
      handler = (ev) => ws.send(JSON.stringify(ev));
      manager.events.on("event", handler);
      ws.send(JSON.stringify({ type: "snapshot", data: manager.list() }));
    },
    onClose() { if (handler) manager.events.off("event", handler); },
  };
}));

// --- statyczny frontend (PWA) ---
app.use("/*", serveStatic({ root: config.staticRoot }));
app.get("*", serveStatic({ path: `${config.staticRoot}/index.html` }));

const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (i) =>
  console.log(`[panel] http://${i.address}:${i.port} (tylko lokalnie, za reverse proxy)`));
injectWebSocket(server);

for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, async () => { for (const b of manager.list()) await manager.stop(b.id); setTimeout(() => process.exit(0), 1500); });
