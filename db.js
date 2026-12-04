import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

export function openDb(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS bots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE NOT NULL,
      username TEXT NOT NULL,
      host TEXT NOT NULL,
      port INTEGER NOT NULL,
      autostart INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts INTEGER NOT NULL,
      ip TEXT,
      bot TEXT,
      action TEXT NOT NULL,
      ok INTEGER NOT NULL,
      detail TEXT
    );
  `);

  const stmt = {
    allBots: db.prepare("SELECT id,name,username,host,port,autostart FROM bots ORDER BY id"),
    getBot: db.prepare("SELECT id,name,username,host,port,autostart FROM bots WHERE id=?"),
    addBot: db.prepare("INSERT INTO bots(name,username,host,port,autostart) VALUES(?,?,?,?,?)"),
    delBot: db.prepare("DELETE FROM bots WHERE id=?"),
    audit: db.prepare("INSERT INTO audit(ts,ip,bot,action,ok,detail) VALUES(?,?,?,?,?,?)"),
    auditList: db.prepare("SELECT id,ts,ip,bot,action,ok,detail FROM audit ORDER BY id DESC LIMIT 500"),
  };

  return {
    close: () => db.close(),
    bots: {
      all: () => stmt.allBots.all(),
      get: (id) => stmt.getBot.get(id),
      add: ({ name, username, host, port, autostart = 0 }) => stmt.addBot.run(name, username, host, port, autostart).lastInsertRowid,
      del: (id) => stmt.delBot.run(id),
    },
    audit: (ip, bot, action, ok, detail = "") => stmt.audit.run(Date.now(), ip, bot, action, ok ? 1 : 0, detail),
    auditList: () => stmt.auditList.all().map((x) => ({ ...x, ok: !!x.ok })),
  };
}
