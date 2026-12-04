"use strict";
// Panel botów: czysty JS bez zależności i bez builda. Dane z serwera wstawiane wyłącznie przez textContent.

const root = document.getElementById("app");
const state = { bots: new Map(), selected: null, logs: [], authed: false, ws: null, wsDelay: 1000 };

// --- helpery ---
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
  return e;
}
const btn = (label, onclick, cls = "") => h("button", { type: "button", class: cls, onclick }, label);
const fmt = (v) => (v == null ? "?" : Math.round(v * 10) / 10);
const timeStr = (ts) => new Date(ts).toLocaleTimeString("pl-PL");
const safeHttps = (u) => { try { const x = new URL(u); return x.protocol === "https:" && !x.username && !x.password ? x.href : null; } catch { return null; } };

async function api(path, method = "GET", body) {
  const r = await fetch(path, {
    method, credentials: "same-origin",
    headers: { "Content-Type": "application/json", "X-Requested-With": "panel" },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null; try { data = await r.json(); } catch { /* brak JSON */ }
  if (r.status === 401 && path !== "/api/login") { showLogin(); throw new Error("unauthorized"); }
  return { ok: r.ok, status: r.status, data };
}

// --- logowanie ---
function showLogin(msg = "") {
  state.authed = false;
  if (state.ws) { try { state.ws.close(); } catch {} state.ws = null; }
  const err = h("p", { class: "err" }, msg);
  const user = h("input", { type: "text", placeholder: "Użytkownik", autocomplete: "username", required: true });
  const pass = h("input", { type: "password", placeholder: "Hasło", autocomplete: "current-password", required: true });
  const form = h("form", { class: "box login", onsubmit: async (e) => {
    e.preventDefault(); err.textContent = "";
    const r = await api("/api/login", "POST", { user: user.value, password: pass.value });
    pass.value = "";
    if (r.ok) start(); else err.textContent = r.status === 429 ? "Zbyt wiele prób, spróbuj później." : "Błędne dane logowania.";
  } }, h("h1", {}, "Panel botów"), user, pass, h("button", { class: "primary", type: "submit" }, "Zaloguj"), err);
  root.replaceChildren(form);
}

// --- widok główny ---
let listEl, detailEl, connEl;

function renderMain() {
  connEl = h("span", { class: "conn" }, "łączenie…");
  listEl = h("div"); detailEl = h("div");
  const addBox = h("details", {}, h("summary", {}, "Dodaj bota"), addForm());
  const auditBox = h("details", { ontoggle: (e) => e.target.open && loadAudit(auditOut) }, h("summary", {}, "Audyt akcji"));
  const auditOut = h("div"); auditBox.append(auditOut);
  root.replaceChildren(h("main", {},
    h("header", { class: "top" }, h("h1", {}, "Panel botów"), h("div", {}, connEl, " ", btn("Wyloguj", logout))),
    listEl, detailEl, addBox, auditBox));
  renderList(); renderDetail();
}

function addForm() {
  const f = (name, ph, val = "") => h("input", { name, placeholder: ph, value: val, required: true });
  const msg = h("p", { class: "err" });
  const form = h("form", { class: "grid", onsubmit: async (e) => {
    e.preventDefault(); msg.textContent = ""; msg.className = "err";
    const d = Object.fromEntries(new FormData(form));
    const r = await api("/api/bots", "POST", { name: d.name.toLowerCase(), username: d.username, host: d.host, port: Number(d.port) });
    if (r.ok) { form.reset(); await reload(); msg.className = "okmsg"; msg.textContent = "Dodano. Hasło bota musi być w .env jako BOT_<NAZWA>_PASSWORD."; }
    else msg.textContent = r.data?.error ?? "Błąd";
  } },
    f("name", "nazwa (a-z0-9_)"), f("username", "nick MC"), f("host", "serwer", "6b6t.org"), f("port", "port", "25565"),
    h("button", { class: "primary", type: "submit" }, "Dodaj"), msg);
  return form;
}

function badge(b) {
  const s = b.state || {};
  if (!s.running) return ["offline", "off"];
  if (s.ready) return ["gotowy", "ok"];
  if (s.online) return ["lobby / online", "warn"];
  return ["łączenie", "warn"];
}

function captchaBox(b) {
  const c = b.captchaLink; const href = safeHttps(c.url);
  return h("div", { class: "captcha" },
    h("p", {}, "Wymagana captcha. Otwórz link, rozwiąż, potem kliknij Restart."),
    href ? h("a", { href, target: "_blank", rel: "noopener noreferrer" }, `Otwórz: ${new URL(href).host}`) : h("span", {}, "(link odrzucony jako niebezpieczny)"),
    h("div", {}, btn("Restart", () => act(b, "restart"), "warn")),
    c.hint ? h("div", { class: "hint" }, c.hint) : null);
}

function card(b) {
  const s = b.state || {}; const [label, cls] = badge(b);
  return h("article", { class: "card" + (state.selected === b.id ? " sel" : "") },
    h("header", {}, h("strong", {}, b.name), h("span", { class: "badge " + cls }, label)),
    h("div", { class: "meta" }, `${b.username} @ ${b.host}:${b.port}`),
    h("div", { class: "stats" }, `HP ${fmt(s.hp)} · głód ${fmt(s.food)} · ${s.pos ? `${s.pos.x} ${s.pos.y} ${s.pos.z}` : "brak pozycji"}`),
    b.captchaLink ? captchaBox(b) : null,
    h("div", { class: "btns" },
      btn("Start", () => act(b, "start")), btn("Stop", () => act(b, "stop")), btn("Restart", () => act(b, "restart"), "warn"),
      btn("Logi / komendy", () => select(b.id)), btn("Usuń", () => del(b), "danger")));
}

function renderList() {
  if (!listEl) return;
  const bots = [...state.bots.values()];
  listEl.replaceChildren(...(bots.length ? bots.map(card) : [h("p", { class: "meta" }, "Brak botów. Dodaj pierwszego poniżej.")]));
}

// --- logi + pole komend ---
let logsEl, cmdOut;
function renderDetail() {
  if (!detailEl) return;
  const b = state.bots.get(state.selected);
  if (!b) { detailEl.replaceChildren(); logsEl = cmdOut = null; return; }
  logsEl = h("pre", { class: "logs" });
  cmdOut = h("p", { class: "err" });
  const input = h("input", { placeholder: "/tpa nick  ·  /tpy nick  ·  /msg nick tekst", autocomplete: "off", maxlength: "230" });
  const form = h("form", { class: "row", onsubmit: async (e) => {
    e.preventDefault(); const text = input.value.trim(); if (!text) return;
    const r = await api(`/api/bots/${b.id}/command`, "POST", { text });
    cmdOut.className = r.ok ? "okmsg" : "err";
    cmdOut.textContent = r.ok ? `OK: ${r.data?.detail ?? ""}` : `Odmowa: ${r.data?.detail ?? r.data?.error ?? r.status}`;
    if (r.ok) input.value = "";
  } }, input, h("button", { class: "primary", type: "submit" }, "Wyślij"));
  detailEl.replaceChildren(h("div", { class: "box" }, h("strong", {}, `Logi: ${b.name}`), logsEl, form, cmdOut));
  logsEl.textContent = state.logs.map((l) => `${timeStr(l.ts)}  ${l.line}`).join("\n");
  logsEl.scrollTop = logsEl.scrollHeight;
}

function appendLog(entry) {
  state.logs.push(entry); if (state.logs.length > 500) state.logs.shift();
  if (!logsEl) return;
  const atBottom = logsEl.scrollHeight - logsEl.scrollTop - logsEl.clientHeight < 40;
  logsEl.append(`${timeStr(entry.ts)}  ${entry.line}\n`);
  if (atBottom) logsEl.scrollTop = logsEl.scrollHeight;
}

async function select(id) {
  state.selected = id; state.logs = [];
  const r = await api(`/api/bots/${id}/logs`);
  if (r.ok) state.logs = r.data;
  renderList(); renderDetail();
  detailEl?.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

// --- akcje ---
async function act(b, op) {
  const r = await api(`/api/bots/${b.id}/${op}`, "POST");
  if (!r.ok) alert(r.data?.error ?? "Błąd");
}
async function del(b) {
  if (!confirm(`Usunąć bota ${b.name}? (zatrzyma go i usunie z listy)`)) return;
  await api(`/api/bots/${b.id}`, "DELETE");
  if (state.selected === b.id) state.selected = null;
  await reload();
}
async function logout() { await api("/api/logout", "POST").catch(() => {}); showLogin(); }
async function loadAudit(out) {
  const r = await api("/api/audit"); if (!r.ok) return;
  out.replaceChildren(h("table", {},
    h("tr", {}, ...["czas", "ip", "bot", "akcja", "ok", "szczegóły"].map((t) => h("th", {}, t))),
    ...r.data.map((a) => h("tr", {}, h("td", {}, new Date(a.ts).toLocaleString("pl-PL")), h("td", {}, a.ip), h("td", {}, a.bot ?? ""), h("td", {}, a.action), h("td", {}, a.ok ? "✓" : "✗"), h("td", {}, a.detail)))));
}

// --- dane + WebSocket ---
async function reload() {
  const r = await api("/api/bots");
  if (r.ok) { state.bots = new Map(r.data.map((b) => [b.id, b])); renderList(); renderDetail(); }
}

function onEvent(ev) {
  if (ev.type === "snapshot") { state.bots = new Map(ev.data.map((b) => [b.id, b])); renderList(); return; }
  const b = state.bots.get(ev.id);
  if (ev.type === "log") { if (ev.id === state.selected) appendLog(ev.data); return; }
  if (!b) return;
  if (ev.type === "status") b.state = ev.data;
  else if (ev.type === "captchaLink") b.captchaLink = ev.data;
  renderList();
}

function connectWs() {
  if (!state.authed) return;
  const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
  state.ws = ws;
  ws.onopen = () => { state.wsDelay = 1000; if (connEl) { connEl.textContent = "na żywo"; connEl.className = "conn on"; } };
  ws.onmessage = (m) => { try { onEvent(JSON.parse(m.data)); } catch { /* zignoruj */ } };
  ws.onclose = () => {
    if (connEl) { connEl.textContent = "rozłączono"; connEl.className = "conn"; }
    if (state.authed) setTimeout(connectWs, (state.wsDelay = Math.min(state.wsDelay * 2, 30000)));
  };
}

async function start() {
  const r = await api("/api/bots").catch(() => null);
  if (!r || !r.ok) return showLogin();
  state.authed = true;
  state.bots = new Map(r.data.map((b) => [b.id, b]));
  renderMain(); connectWs();
}

if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
start();
