// Przejście lobby 6b6t -> właściwy serwer (logika z Twojego bota):
// po potwierdzeniu logowania czekaj 10 s, idź prosto 2 przejścia (po ~12 s, przerwa 3 s).
// "Gotowy" = bot dostał respawn z trudnością świata jak na głównym serwerze (domyślnie hard).
export function createLobby({ bot, log, onReady, opts = {} }) {
  const o = { startDelayMs: 10_000, pass1Ms: 12_000, pass2Ms: 12_000, pauseMs: 3_000, ...opts };
  let ready = false, stopped = false, pass = 0;
  let startTimer = null, passTimer = null, endTimer = null, keepAlive = null;

  const forward = (v) => { try { bot.setControlState("forward", v); } catch { /* bot rozłączony */ } };
  const clearAll = () => {
    for (const t of [startTimer, passTimer, endTimer]) t && clearTimeout(t);
    keepAlive && clearInterval(keepAlive);
    startTimer = passTimer = endTimer = keepAlive = null;
  };

  function runPass(n) {
    if (stopped || ready) return;
    pass = n;
    log(`[lobby] przejście ${n}: idę prosto`);
    forward(true);
    try { bot.setControlState("jump", false); } catch {}
    keepAlive = setInterval(() => { if (!stopped && !ready) forward(true); }, 1000);
    endTimer = setTimeout(() => {
      clearInterval(keepAlive); keepAlive = null;
      forward(false);
      if (n === 1 && !stopped && !ready) {
        log("[lobby] koniec przejścia 1, przygotowuję drugie");
        passTimer = setTimeout(() => runPass(2), o.pauseMs);
      }
    }, n === 1 ? o.pass1Ms : o.pass2Ms);
  }

  return {
    scheduleStart(trigger) {
      if (stopped || ready || pass > 0 || startTimer) return;
      log(`[lobby] start za ${o.startDelayMs / 1000}s (${trigger})`);
      startTimer = setTimeout(() => { startTimer = null; if (pass === 0) runPass(1); }, o.startDelayMs);
    },
    markReady(trigger) {
      if (stopped || ready) return false;
      ready = true; clearAll(); forward(false);
      log(`[lobby] właściwy serwer osiągnięty (${trigger})`);
      onReady(trigger);
      return true;
    },
    stop() { stopped = true; clearAll(); forward(false); },
    get isReady() { return ready; },
  };
}

// Komunikat serwera "You're playing on worker" = jesteśmy na właściwym serwerze.
// messagestr jest już bez kolorów/formatowania. Wzorzec zakotwiczony na początku wiadomości
// (opcjonalny prefiks [..]), żeby gracz piszący "worker" na czacie nie oszukał bota.
// Zmiana bez edycji kodu: READY_CHAT_REGEX w .env.
export const DEFAULT_READY_CHAT = String.raw`^\W*(?:\[[^\]]*\]\s*)?you(?:['’]re| are) playing on worker`;
export const makeReadyMatcher = (src = DEFAULT_READY_CHAT) => {
  const re = new RegExp(src, "i");
  return (msg) => re.test(String(msg).trim());
};
