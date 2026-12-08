import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const GLOBAL_DB_KEY = "__xiaozhiSqliteInstance";
const GLOBAL_DB_PATH_KEY = "__xiaozhiSqlitePath";

type GlobalWithDb = typeof globalThis & {
  [GLOBAL_DB_KEY]?: DatabaseSync;
  [GLOBAL_DB_PATH_KEY]?: string;
};

export function getDataDir(): string {
  return process.env.XIAOZHI_DATA_DIR || path.join(process.cwd(), "data");
}

export function getDbPath(): string {
  return path.join(getDataDir(), "sumi.db");
}

/** Returns YYYY-MM-DD in Vietnam time (UTC+7). */
export function getVnDateKey(ts = Date.now()): string {
  const d = new Date(ts + 7 * 60 * 60 * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Returns hour 0..23 and HH:mm in Vietnam time (UTC+7). */
export function getVnClock(ts = Date.now()): { day: string; hour: number; hhmm: string } {
  const d = new Date(ts + 7 * 60 * 60 * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  const hour = d.getUTCHours();
  const min = d.getUTCMinutes();
  return {
    day: `${y}-${m}-${day}`,
    hour,
    hhmm: `${String(hour).padStart(2, "0")}:${String(min).padStart(2, "0")}`,
  };
}

function initSchema(db: DatabaseSync): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS bots (
      id TEXT PRIMARY KEY,
      display_name TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      greeting TEXT NOT NULL DEFAULT '',
      language TEXT NOT NULL,
      max_text_length INTEGER NOT NULL DEFAULT 16,
      music_api_url TEXT NOT NULL DEFAULT '',
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bot_connections (
      id TEXT PRIMARY KEY,
      bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
      sort_order INTEGER NOT NULL DEFAULT 0,
      label TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      ota_url TEXT NOT NULL,
      device_id TEXT NOT NULL,
      client_id TEXT NOT NULL,
      board_name TEXT NOT NULL,
      firmware_version TEXT NOT NULL,
      ws_url TEXT NOT NULL DEFAULT '',
      ws_token TEXT NOT NULL DEFAULT '',
      protocol_version INTEGER NOT NULL DEFAULT 1,
      activated INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_bot_connections_bot
      ON bot_connections(bot_id, sort_order);

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS connection_health (
      connection_id TEXT PRIMARY KEY REFERENCES bot_connections(id) ON DELETE CASCADE,
      bot_id TEXT NOT NULL,
      label TEXT NOT NULL,
      device_id TEXT NOT NULL,
      ok INTEGER NOT NULL,
      skipped_active INTEGER NOT NULL DEFAULT 0,
      error TEXT,
      ota_ok INTEGER,
      ota_error TEXT,
      ws_ok INTEGER,
      ws_error TEXT,
      latency_ms INTEGER,
      checked_at INTEGER NOT NULL,
      consecutive_failures INTEGER NOT NULL DEFAULT 0,
      circuit_open INTEGER NOT NULL DEFAULT 0,
      circuit_opened_at INTEGER,
      last_alerted_at INTEGER,
      last_alerted_error TEXT
    );

    CREATE TABLE IF NOT EXISTS health_check_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      connection_id TEXT NOT NULL,
      bot_id TEXT NOT NULL,
      label TEXT NOT NULL,
      ok INTEGER NOT NULL,
      latency_ms INTEGER,
      error TEXT,
      checked_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_health_logs_time
      ON health_check_logs(checked_at);
    CREATE INDEX IF NOT EXISTS idx_health_logs_conn_time
      ON health_check_logs(connection_id, checked_at);

    CREATE TABLE IF NOT EXISTS daily_stats (
      day TEXT PRIMARY KEY,
      sessions_total INTEGER NOT NULL DEFAULT 0,
      sessions_vi INTEGER NOT NULL DEFAULT 0,
      sessions_en INTEGER NOT NULL DEFAULT 0,
      messages_total INTEGER NOT NULL DEFAULT 0,
      messages_text INTEGER NOT NULL DEFAULT 0,
      messages_voice INTEGER NOT NULL DEFAULT 0,
      messages_vi INTEGER NOT NULL DEFAULT 0,
      messages_en INTEGER NOT NULL DEFAULT 0,
      failovers_total INTEGER NOT NULL DEFAULT 0,
      rate_limited_total INTEGER NOT NULL DEFAULT 0,
      idle_disconnects_total INTEGER NOT NULL DEFAULT 0,
      peak_online INTEGER NOT NULL DEFAULT 0,
      peak_online_at INTEGER,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS daily_connection_stats (
      day TEXT NOT NULL,
      connection_id TEXT NOT NULL,
      bot_id TEXT NOT NULL,
      label TEXT NOT NULL,
      sessions_count INTEGER NOT NULL DEFAULT 0,
      messages_count INTEGER NOT NULL DEFAULT 0,
      handshake_errors INTEGER NOT NULL DEFAULT 0,
      health_checks_total INTEGER NOT NULL DEFAULT 0,
      health_checks_failed INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (day, connection_id)
    );

    CREATE TABLE IF NOT EXISTS hourly_stats (
      day TEXT NOT NULL,
      hour INTEGER NOT NULL,
      sessions_count INTEGER NOT NULL DEFAULT 0,
      messages_count INTEGER NOT NULL DEFAULT 0,
      peak_online INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (day, hour)
    );
  `);
}

export function getDb(): DatabaseSync {
  const targetPath = getDbPath();
  const g = globalThis as GlobalWithDb;

  if (g[GLOBAL_DB_KEY] && g[GLOBAL_DB_PATH_KEY] === targetPath) {
    return g[GLOBAL_DB_KEY];
  }

  if (g[GLOBAL_DB_KEY]) {
    try {
      g[GLOBAL_DB_KEY].close();
    } catch {
      // Ignore previous handle close error when switching data dir in tests
    }
    g[GLOBAL_DB_KEY] = undefined;
  }

  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const db = new DatabaseSync(targetPath);
  initSchema(db);
  g[GLOBAL_DB_KEY] = db;
  g[GLOBAL_DB_PATH_KEY] = targetPath;
  return db;
}

export function closeDb(): void {
  const g = globalThis as GlobalWithDb;
  if (g[GLOBAL_DB_KEY]) {
    try {
      g[GLOBAL_DB_KEY].close();
    } catch {
      // Ignore close errors
    }
    g[GLOBAL_DB_KEY] = undefined;
    g[GLOBAL_DB_PATH_KEY] = undefined;
  }
}

export function getSettingJson<T>(key: string): T | null {
  const db = getDb();
  const row = db
    .prepare("SELECT value FROM app_settings WHERE key = ?")
    .get(key) as { value: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return null;
  }
}

export function setSettingJson(key: string, value: unknown): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO app_settings (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(key, JSON.stringify(value), Date.now());
}

export function withTransaction<T>(fn: (db: DatabaseSync) => T): T {
  const db = getDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const out = fn(db);
    db.exec("COMMIT");
    return out;
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // Ignore rollback error
    }
    throw err;
  }
}
