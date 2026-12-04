import { EventEmitter } from "node:events";
import { Worker } from "node:worker_threads";
import path from "node:path";

export function makeManager({ policyPath, kitbotPath }) {
  const bots = new Map();
  const workers = new Map();
  const logs = new Map();
  const events = new EventEmitter();

  const emit = (ev) => events.emit("event", ev);
  const pushLog = (bot, line) => {
    const arr = logs.get(bot.id) ?? [];
    arr.push({ ts: Date.now(), line: String(line).slice(0, 500) });
    if (arr.length > 500) arr.shift();
    logs.set(bot.id, arr);
    emit({ type: "log", id: bot.id, data: arr.at(-1) });
  };

  function register(bot) {
    const entry = { ...bot, state: { running: false, online: false, ready: false, hp: null, food: null, pos: null, loggedIn: false } };
    bots.set(entry.id, entry);
  }

  async function start(id) {
    const bot = bots.get(id);
    if (!bot) throw new Error("brak bota");
    if (workers.has(id)) return;

    bot.state.running = true;
    emit({ type: "snapshot", data: list() });
    const worker = new Worker(path.resolve(process.cwd(), "botWorker.js"), {
      workerData: { bot, policyPath, kitbotPath },
    });
    workers.set(id, worker);

    worker.on("message", (m) => {
      if (m.t === "log") pushLog(bot, m.line);
      else if (m.t === "status") {
        bot.state = { ...bot.state, running: true, ...m };
        emit({ type: "status", id, data: bot.state });
      } else if (m.t === "captcha-link") {
        bot.captchaLink = m;
        emit({ type: "captchaLink", id, data: m });
      } else if (m.t === "fatal") {
        pushLog(bot, "Worker zatrzymany z powodu błędu konfiguracji");
      }
      if (m.reqId) pending(m.reqId, m);
    });
    worker.on("error", (err) => pushLog(bot, `błąd workera: ${err.message}`));
    worker.on("exit", (code) => {
      workers.delete(id);
      bot.state.running = false;
      bot.state.online = false;
      pushLog(bot, `worker zakończył działanie (${code})`);
      emit({ type: "snapshot", data: list() });
    });
  }

  const pendingActions = new Map();
  function pending(reqId, message) {
    const p = pendingActions.get(reqId);
    if (p) { pendingActions.delete(reqId); p.resolve({ ok: message.ok, detail: message.detail }); }
  }

  async function stop(id) {
    const worker = workers.get(id);
    if (!worker) {
      const bot = bots.get(id); if (bot) bot.state.running = false;
      return;
    }
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 1500);
      worker.once("exit", () => { clearTimeout(timer); resolve(); });
      worker.postMessage({ t: "stop" });
    });
  }

  async function restart(id) { await stop(id); await start(id); }
  async function remove(id) { await stop(id); workers.delete(id); bots.delete(id); logs.delete(id); }

  function action(id, action) {
    const worker = workers.get(id);
    if (!worker) return Promise.resolve({ ok: false, detail: "bot nie działa" });
    const reqId = `${id}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    return new Promise((resolve) => {
      pendingActions.set(reqId, { resolve });
      const timer = setTimeout(() => { pendingActions.delete(reqId); resolve({ ok: false, detail: "timeout workera" }); }, 5000);
      pendingActions.get(reqId).resolve = (v) => { clearTimeout(timer); resolve(v); };
      worker.postMessage({ t: "action", action, reqId });
    });
  }

  function list() { return [...bots.values()].map(({ id, name, username, host, port, state, captchaLink }) => ({ id, name, username, host, port, state, captchaLink: captchaLink ?? null })); }
  function logsFor(id) { return logs.get(id) ?? []; }

  return { register, start, stop, restart, remove, action, list, logs: logsFor, events };
}
