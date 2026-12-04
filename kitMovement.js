// Ruch dla kitbota: pathfinder (bez kopania i parkouru) + weryfikacja, że bot faktycznie stoi na celu.
import pf from "mineflayer-pathfinder";
const { pathfinder, Movements, goals } = pf;

export const installPathfinder = (bot) => bot.loadPlugin(pathfinder);

export function makeGoTo(bot, { timeoutMs = 60_000, attempts = 2 } = {}) {
  return async function goTo(p, signal) {
    const mv = new Movements(bot);
    mv.canDig = false; mv.allowParkour = false; mv.allow1by1towers = false; // nie niszcz bazy
    bot.pathfinder.setMovements(mv);
    const goal = new goals.GoalBlock(p.x, p.y, p.z);

    for (let attempt = 1; attempt <= attempts; attempt++) {
      if (signal?.aborted) throw signal.reason ?? new Error("przerwano");
      let timer;
      const onAbort = () => bot.pathfinder.stop();
      signal?.addEventListener("abort", onAbort, { once: true });
      try {
        await Promise.race([
          bot.pathfinder.goto(goal),
          new Promise((_, rej) => { timer = setTimeout(() => { bot.pathfinder.stop(); rej(new Error("pathfinder: timeout")); }, timeoutMs); }),
        ]);
        const e = bot.entity.position;
        if (Math.floor(e.x) === p.x && Math.floor(e.z) === p.z && Math.abs(e.y - p.y) < 1.5) return;
        throw new Error(`nie stoję na celu (${p.x} ${p.y} ${p.z})`);
      } catch (err) {
        if (signal?.aborted) throw signal.reason ?? err;
        if (attempt === attempts) throw err;
      } finally { clearTimeout(timer); signal?.removeEventListener("abort", onAbort); }
    }
  };
}
