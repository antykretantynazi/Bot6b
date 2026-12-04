// Kitbot: kolejka zamówień "-kit <nazwa>" -> płytka naciskowa -> /tpa -> (tpy | timeout) -> kill i respawn.
// Bez zależności od pathfindera: ruch dostarcza `goTo(pos, signal)` (patrz kitMovement.js).
// Odrodzenie po śmierci (bot.respawn) zapewnia worker.

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const abortErr = (sig) => (sig?.reason instanceof Error ? sig.reason : new Error("przerwano"));

export function createKitbot({ bot, log, config: cfg, goTo }) {
  const T = cfg.timing;
  const cmdRe = new RegExp(`^${escapeRe(cfg.chat.commandPrefix)}\\s+([A-Za-z0-9_-]{1,32})(?:\\s+(\\d{1,2}))?\\s*$`, "i");
  const queue = [];
  let current = null, running = false, loopActive = false, expectingDeath = false, lastTpaAt = 0;

  // --- narzędzia czekania (przerywalne) ---
  const sleep = (ms, sig) => new Promise((res, rej) => {
    if (sig?.aborted) return rej(abortErr(sig));
    const onAbort = () => { clearTimeout(t); rej(abortErr(sig)); };
    const t = setTimeout(() => { sig?.removeEventListener("abort", onAbort); res(); }, ms);
    sig?.addEventListener("abort", onAbort, { once: true });
  });

  // true = zdarzenie nastąpiło, false = timeout
  const waitEvent = (name, ms, sig) => new Promise((res, rej) => {
    if (sig?.aborted) return rej(abortErr(sig));
    const finish = (v) => { clearTimeout(t); bot.removeListener(name, onEv); sig?.removeEventListener("abort", onAbort); res(v); };
    const onEv = () => finish(true);
    const onAbort = () => { clearTimeout(t); bot.removeListener(name, onEv); rej(abortErr(sig)); };
    const t = setTimeout(() => finish(false), ms);
    bot.on(name, onEv);
    sig?.addEventListener("abort", onAbort, { once: true });
  });

  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

  // true = bot został teleportowany (gracz zrobił /tpy), false = timeout
  const waitTeleport = (from, ms, sig) => new Promise((res, rej) => {
    if (sig?.aborted) return rej(abortErr(sig));
    const finish = (v) => { clearTimeout(t); bot.removeListener("forcedMove", onMove); sig?.removeEventListener("abort", onAbort); res(v); };
    const onMove = () => { const p = bot.entity?.position; if (p && dist(p, from) > T.teleportMinDistance) finish(true); };
    const onAbort = () => { clearTimeout(t); bot.removeListener("forcedMove", onMove); rej(abortErr(sig)); };
    const t = setTimeout(() => finish(false), ms);
    bot.on("forcedMove", onMove);
    sig?.addEventListener("abort", onAbort, { once: true });
  });

  const fill = (tpl, v) => tpl.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? "");
  const notify = (nick, key, vars = {}) => {
    if (!cfg.notify) return;
    try { bot.chat(`/msg ${nick} ${fill(cfg.messages[key], vars)}`); } catch { /* ignoruj */ }
  };

  // --- zamówienia ---
  function enqueue({ nick, kit, count, source = "chat" }) {
    const entry = cfg.whitelist.get(String(nick).toLowerCase());
    if (!entry) return { ok: false, detail: "nick poza listą kitbota" };
    const k = cfg.kits.get(String(kit).toLowerCase());
    if (!k) { notify(entry.nick, "unknown", { kits: [...cfg.kits.values()].map((x) => x.name).join(", ") }); return { ok: false, detail: "nieznany kit" }; }
    if (current?.nick === entry.nick || queue.some((j) => j.nick === entry.nick)) return { ok: false, detail: "masz już zamówienie w kolejce" };
    if (queue.length >= cfg.queueMax) return { ok: false, detail: "kolejka pełna" };
    const n = Number.isInteger(count) && count > 0 ? Math.min(count, entry.max) : entry.max; // brak liczby = tyle ile wolno
    const job = { nick: entry.nick, kit: k, count: n, source, phase: "w kolejce", ctl: null };
    queue.push(job);
    const pos = queue.length + (current ? 1 : 0);
    log(`[kit] zamówienie: ${job.nick} ${k.name} x${n} (${source}), pozycja ${pos}`);
    if (current) notify(job.nick, "queued", { pos });
    loop();
    return { ok: true, detail: `w kolejce (#${pos}), ${k.name} x${n}` };
  }

  function handleLine(line) {
    if (!running) return;
    const text = String(line).trim();
    for (const re of cfg.chat.patterns) {
      const m = re.exec(text);
      if (!m) continue;
      const { nick, msg } = m.groups;
      if (nick.toLowerCase() === String(bot.username).toLowerCase()) return;
      const c = cmdRe.exec(msg.trim());
      if (c) enqueue({ nick, kit: c[1], count: c[2] ? Number(c[2]) : undefined, source: "chat" });
      return; // pierwszy pasujący wzorzec rozstrzyga (anty-spoofing: wzorce zakotwiczone na początku linii)
    }
  }

  // --- główna pętla ---
  async function loop() {
    if (loopActive) return;
    loopActive = true;
    try {
      while (running && queue.length) {
        const job = queue.shift();
        current = job; job.ctl = new AbortController();
        try { await handle(job, job.ctl.signal); }
        catch (e) { await onJobError(job, e); }
        finally { current = null; expectingDeath = false; }
      }
    } finally { loopActive = false; }
  }

  async function handle(job, sig) {
    // 1) zbierz kity z płytki
    for (let i = 1; i <= job.count; i++) {
      job.phase = `płytka ${i}/${job.count}`;
      await goTo(job.kit.plate, sig);
      await sleep(T.plateWaitMs, sig);
      if (i < job.count) { await goTo(job.kit.stepOff, sig); await sleep(T.repeatWaitMs, sig); }
    }

    // 2) cooldown /tpa serwera
    job.phase = "cooldown tpa";
    const wait = lastTpaAt + T.tpaCooldownMs - Date.now();
    if (wait > 0) await sleep(wait, sig);

    // 3) /tpa i czekanie na /tpy gracza
    job.phase = "czekam na tpy";
    const p = bot.entity.position;
    const from = { x: p.x, y: p.y, z: p.z };
    bot.chat(`/tpa ${job.nick}`);
    lastTpaAt = Date.now();
    notify(job.nick, "sent", { sec: Math.round(T.tpyTimeoutMs / 1000) });
    const teleported = await waitTeleport(from, T.tpyTimeoutMs, sig);

    if (teleported) {
      // 4a) jesteśmy u gracza: czekaj aż go zabije, inaczej /kill (przedmioty wypadają pod nogami gracza)
      job.phase = "dostarczono, kill";
      log(`[kit] ${job.nick} zaakceptował tpa`);
      expectingDeath = true;
      const died = await waitEvent("death", T.killAfterTeleportMs, sig);
      if (died) { if (!(await waitEvent("spawn", T.respawnTimeoutMs))) throw new Error("brak respawnu"); }
      else await killAndRespawn();
      expectingDeath = false;
    } else {
      // 4b) brak /tpy w czasie: do strefy czyszczenia (hoppery), /kill, respawn w łóżku
      log(`[kit] ${job.nick} nie zaakceptował tpa w czasie`);
      notify(job.nick, "timeout");
      await cleanAndKill(job, sig);
    }
    log(`[kit] zakończono: ${job.nick}`);
  }

  async function killAndRespawn() {
    expectingDeath = true;
    const spawned = waitEvent("spawn", T.respawnTimeoutMs);
    bot.chat("/kill");
    const ok = await spawned;
    expectingDeath = false;
    if (!ok) throw new Error("brak respawnu po /kill");
  }

  async function cleanAndKill(job, sig) {
    job.phase = "strefa czyszczenia";
    await goTo(cfg.cleaning.zone, sig);
    await sleep(cfg.cleaning.holdMs, sig);
    await killAndRespawn();
  }

  async function onJobError(job, e) {
    log(`[kit] błąd zamówienia ${job.nick}: ${e.message}`);
    if (!running) return;
    notify(job.nick, "failed");
    if (job.diedDuringJob) return; // bot zginął i już się odrodził, przedmioty przepadły
    try { await cleanAndKill(job, new AbortController().signal); } // reset: oddaj przedmioty do hopperów
    catch (e2) { log(`[kit] reset po błędzie nieudany: ${e2.message}`); }
  }

  const onDeath = () => {
    if (!current || expectingDeath) return;
    current.diedDuringJob = true;
    current.ctl.abort(new Error("bot zginął w trakcie zamówienia"));
  };

  return {
    start() { running = true; bot.on("death", onDeath); log(`[kit] kitbot aktywny (${cfg.kits.size} kitów, ${cfg.whitelist.size} osób)`); },
    stop() { running = false; bot.removeListener("death", onDeath); queue.length = 0; current?.ctl?.abort(new Error("zatrzymano")); },
    enqueue, handleLine,
    snapshot: () => ({ queue: queue.length, busy: !!current, current: current && { nick: current.nick, kit: current.kit.name, count: current.count, phase: current.phase } }),
  };
}
