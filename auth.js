import crypto from "node:crypto";

function timingSafeEqualText(a, b) {
  const aa = Buffer.from(String(a), "utf8");
  const bb = Buffer.from(String(b), "utf8");
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
}

function verifyHash(password, encoded) {
  const [salt, expected] = String(encoded).split(":");
  if (!salt || !expected) return false;
  const actual = crypto.scryptSync(password, salt, 64).toString("hex");
  return timingSafeEqualText(actual, expected);
}

export function makeAuth(config) {
  if (!config.panelPasswordHash && !config.panelPassword) {
    throw new Error("Ustaw PANEL_PASSWORD lub PANEL_PASSWORD_HASH w .env");
  }
  const sessions = new Map();

  return {
    checkCredentials(user, password) {
      if (!timingSafeEqualText(user, config.panelUser)) return false;
      if (config.panelPasswordHash) return verifyHash(password, config.panelPasswordHash);
      return timingSafeEqualText(password, config.panelPassword);
    },
    issue() {
      const sid = crypto.randomBytes(32).toString("base64url");
      sessions.set(sid, Date.now() + config.sessionTtlMs);
      return sid;
    },
    verify(sid) {
      if (!sid) return false;
      const expires = sessions.get(sid);
      if (!expires) return false;
      if (expires <= Date.now()) { sessions.delete(sid); return false; }
      return true;
    },
    revoke(sid) { if (sid) sessions.delete(sid); },
  };
}

export function makeLoginLimiter({ maxFails = 5, windowMs = 15 * 60 * 1000 } = {}) {
  const attempts = new Map();
  const cleanup = (entry, now) => entry.filter((t) => now - t < windowMs);
  return {
    blocked(ip) {
      const now = Date.now();
      const entry = cleanup(attempts.get(ip) ?? [], now);
      attempts.set(ip, entry);
      return entry.length >= maxFails;
    },
    fail(ip) {
      const now = Date.now();
      const entry = cleanup(attempts.get(ip) ?? [], now);
      entry.push(now); attempts.set(ip, entry);
    },
    ok(ip) { attempts.delete(ip); },
  };
}
