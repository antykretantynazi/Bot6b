import fs from "node:fs";
import path from "node:path";
import { config as loadEnv } from "dotenv";

loadEnv();

const cwd = process.cwd();
const num = (value, fallback) => {
  const n = Number(value);
  return value !== undefined && value !== "" && Number.isFinite(n) ? n : fallback;
};

export const config = Object.freeze({
  host: process.env.HOST || "127.0.0.1",
  port: num(process.env.PORT, 3000),
  publicOrigin: (process.env.PUBLIC_ORIGIN || "").replace(/\/$/, ""),
  staticRoot: path.resolve(cwd, process.env.STATIC_ROOT || "."),
  dbPath: path.resolve(cwd, process.env.DB_PATH || "./data/panel.db"),
  policyPath: path.resolve(cwd, process.env.POLICY_PATH || "./policy.json"),
  kitbotPath: path.resolve(cwd, process.env.KITBOT_PATH || "./kitbot.json"),
  cookieSecure: (process.env.COOKIE_SECURE || "true").toLowerCase() === "true",
  sessionTtlMs: num(process.env.SESSION_TTL_MS, 12 * 60 * 60 * 1000),
  panelUser: process.env.PANEL_USER || "admin",
  panelPassword: process.env.PANEL_PASSWORD || "",
  panelPasswordHash: process.env.PANEL_PASSWORD_HASH || "",
});

for (const dir of [path.dirname(config.dbPath)]) fs.mkdirSync(dir, { recursive: true });
