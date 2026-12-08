import fs from "node:fs";
import path from "node:path";
import type { BotConnection, BotId } from "../lib/xiaozhi-types";
import { getDataDir, getDb, getSettingJson, setSettingJson, withTransaction } from "./db";
import { loadGuardConfig } from "./stats-store";

export type HealthCheckMode = "ota_and_ws" | "ws_only" | "ota_only";

export interface TelegramConfig {
  enabled: boolean;
  botToken: string;
  chatId: string;
  messageThreadId: string;
  intervalMinutes: number;
  alertCooldownMinutes: number;
  checkMode: HealthCheckMode;
  notifyOnRecovery: boolean;
  dailySummaryEnabled: boolean;
  dailySummaryTime: string; // "HH:mm" in UTC+7
  lastDailySummaryDate: string; // "YYYY-MM-DD" in UTC+7
  updatedAt: number;
}

export type TelegramConfigUpdate = Partial<Omit<TelegramConfig, "updatedAt">>;

export interface ConnectionHealthResult {
  botId: BotId;
  connectionId: string;
  label: string;
  deviceId: string;
  ok: boolean;
  skippedActive?: boolean;
  error?: string;
  otaOk?: boolean;
  otaError?: string;
  wsOk?: boolean;
  wsError?: string;
  latencyMs?: number;
  checkedAt: number;
  consecutiveFailures: number;
  circuitOpen?: boolean;
  circuitOpenedAt?: number;
  lastAlertedAt?: number;
  lastAlertedError?: string;
}

export interface HealthMonitorMeta {
  lastRunAt: number | null;
  lastDurationMs: number | null;
  lastAlertSentAt: number | null;
  lastAlertError: string | null;
}

export interface HealthMonitorState extends HealthMonitorMeta {
  results: Record<string, ConnectionHealthResult>;
}

function getLegacyTelegramFile(): string {
  return path.join(getDataDir(), "telegram.json");
}

function getLegacyHealthStateFile(): string {
  return path.join(getDataDir(), "health-state.json");
}

export function createDefaultTelegramConfig(): TelegramConfig {
  return {
    enabled: false,
    botToken: "",
    chatId: "",
    messageThreadId: "",
    intervalMinutes: 5,
    alertCooldownMinutes: 30,
    checkMode: "ota_and_ws",
    notifyOnRecovery: true,
    dailySummaryEnabled: false,
    dailySummaryTime: "22:00",
    lastDailySummaryDate: "",
    updatedAt: Date.now(),
  };
}

function isValidCheckMode(v: unknown): v is HealthCheckMode {
  return v === "ota_and_ws" || v === "ws_only" || v === "ota_only";
}

function isValidTimeHHMM(v: unknown): v is string {
  return typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v.trim());
}

function normalizeTelegramConfig(raw: unknown): TelegramConfig {
  const base = createDefaultTelegramConfig();
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Partial<TelegramConfig>;

  const intervalMinutes =
    typeof r.intervalMinutes === "number" &&
    Number.isFinite(r.intervalMinutes) &&
    r.intervalMinutes >= 1 &&
    r.intervalMinutes <= 1440
      ? Math.round(r.intervalMinutes)
      : base.intervalMinutes;

  const alertCooldownMinutes =
    typeof r.alertCooldownMinutes === "number" &&
    Number.isFinite(r.alertCooldownMinutes) &&
    r.alertCooldownMinutes >= 0 &&
    r.alertCooldownMinutes <= 1440
      ? Math.round(r.alertCooldownMinutes)
      : base.alertCooldownMinutes;

  const rawThread = typeof r.messageThreadId === "string" ? r.messageThreadId.trim() : "";

  return {
    enabled: typeof r.enabled === "boolean" ? r.enabled : base.enabled,
    botToken: typeof r.botToken === "string" ? r.botToken.trim().slice(0, 200) : "",
    chatId: typeof r.chatId === "string" ? r.chatId.trim().slice(0, 120) : "",
    messageThreadId: /^\d+$/.test(rawThread) ? rawThread : "",
    intervalMinutes,
    alertCooldownMinutes,
    checkMode: isValidCheckMode(r.checkMode) ? r.checkMode : base.checkMode,
    notifyOnRecovery:
      typeof r.notifyOnRecovery === "boolean" ? r.notifyOnRecovery : base.notifyOnRecovery,
    dailySummaryEnabled:
      typeof r.dailySummaryEnabled === "boolean"
        ? r.dailySummaryEnabled
        : base.dailySummaryEnabled,
    dailySummaryTime: isValidTimeHHMM(r.dailySummaryTime)
      ? r.dailySummaryTime.trim()
      : base.dailySummaryTime,
    lastDailySummaryDate:
      typeof r.lastDailySummaryDate === "string" ? r.lastDailySummaryDate.trim().slice(0, 20) : "",
    updatedAt: typeof r.updatedAt === "number" ? r.updatedAt : base.updatedAt,
  };
}

export function validateTelegramUpdate(update: TelegramConfigUpdate): string | null {
  if (
    update.botToken !== undefined &&
    update.botToken.trim() &&
    !/^\d+:[A-Za-z0-9_-]{20,}$/.test(update.botToken.trim())
  ) {
    return "Bot Token không đúng định dạng Telegram (VD: 123456789:ABCdef...)";
  }
  if (update.chatId !== undefined && update.chatId.trim().length > 120) {
    return "Chat ID tối đa 120 ký tự";
  }
  if (
    update.messageThreadId !== undefined &&
    update.messageThreadId.trim() &&
    !/^\d+$/.test(update.messageThreadId.trim())
  ) {
    return "Topic / Thread ID phải là số nguyên dương";
  }
  if (
    update.intervalMinutes !== undefined &&
    (!Number.isInteger(update.intervalMinutes) ||
      update.intervalMinutes < 1 ||
      update.intervalMinutes > 1440)
  ) {
    return "Chu kỳ kiểm tra phải từ 1 đến 1440 phút";
  }
  if (
    update.alertCooldownMinutes !== undefined &&
    (!Number.isInteger(update.alertCooldownMinutes) ||
      update.alertCooldownMinutes < 0 ||
      update.alertCooldownMinutes > 1440)
  ) {
    return "Thời gian chờ lặp cảnh báo phải từ 0 đến 1440 phút";
  }
  if (update.checkMode !== undefined && !isValidCheckMode(update.checkMode)) {
    return "Chế độ kiểm tra không hợp lệ";
  }
  if (update.dailySummaryTime !== undefined && !isValidTimeHHMM(update.dailySummaryTime)) {
    return "Giờ gửi báo cáo ngày phải có dạng HH:mm (VD: 22:00)";
  }
  return null;
}

export function loadTelegramConfig(): TelegramConfig {
  const stored = getSettingJson<TelegramConfig>("telegram");
  if (stored) {
    return normalizeTelegramConfig(stored);
  }

  // One-time migration from legacy data/telegram.json if present
  try {
    const legacy = JSON.parse(fs.readFileSync(getLegacyTelegramFile(), "utf8")) as unknown;
    const normalized = normalizeTelegramConfig(legacy);
    setSettingJson("telegram", normalized);
    return normalized;
  } catch {
    const fresh = createDefaultTelegramConfig();
    setSettingJson("telegram", fresh);
    return fresh;
  }
}

export function saveTelegramConfig(patch: TelegramConfigUpdate): TelegramConfig {
  const current = loadTelegramConfig();
  const next = normalizeTelegramConfig({
    ...current,
    ...patch,
    updatedAt: Date.now(),
  });
  setSettingJson("telegram", next);
  return next;
}

export function isTelegramConfigured(cfg: TelegramConfig): boolean {
  return Boolean(cfg.botToken.trim() && cfg.chatId.trim());
}

export function createDefaultHealthState(): HealthMonitorState {
  return {
    lastRunAt: null,
    lastDurationMs: null,
    lastAlertSentAt: null,
    lastAlertError: null,
    results: {},
  };
}

function rowToHealthResult(row: Record<string, unknown>): ConnectionHealthResult {
  return {
    botId: row.bot_id === "en" ? "en" : "vi",
    connectionId: String(row.connection_id),
    label: String(row.label),
    deviceId: String(row.device_id),
    ok: Number(row.ok) === 1,
    skippedActive: Number(row.skipped_active) === 1 ? true : undefined,
    error: typeof row.error === "string" ? row.error : undefined,
    otaOk:
      row.ota_ok === null || row.ota_ok === undefined ? undefined : Number(row.ota_ok) === 1,
    otaError: typeof row.ota_error === "string" ? row.ota_error : undefined,
    wsOk: row.ws_ok === null || row.ws_ok === undefined ? undefined : Number(row.ws_ok) === 1,
    wsError: typeof row.ws_error === "string" ? row.ws_error : undefined,
    latencyMs: typeof row.latency_ms === "number" ? row.latency_ms : undefined,
    checkedAt: Number(row.checked_at),
    consecutiveFailures: Number(row.consecutive_failures || 0),
    circuitOpen: Number(row.circuit_open) === 1 ? true : undefined,
    circuitOpenedAt:
      typeof row.circuit_opened_at === "number" ? row.circuit_opened_at : undefined,
    lastAlertedAt: typeof row.last_alerted_at === "number" ? row.last_alerted_at : undefined,
    lastAlertedError:
      typeof row.last_alerted_error === "string" ? row.last_alerted_error : undefined,
  };
}

function upsertHealthRow(db: ReturnType<typeof getDb>, r: ConnectionHealthResult): void {
  db.prepare(
    `INSERT INTO connection_health (
       connection_id, bot_id, label, device_id, ok, skipped_active, error,
       ota_ok, ota_error, ws_ok, ws_error, latency_ms, checked_at,
       consecutive_failures, circuit_open, circuit_opened_at,
       last_alerted_at, last_alerted_error
     )
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(connection_id) DO UPDATE SET
       bot_id = excluded.bot_id,
       label = excluded.label,
       device_id = excluded.device_id,
       ok = excluded.ok,
       skipped_active = excluded.skipped_active,
       error = excluded.error,
       ota_ok = excluded.ota_ok,
       ota_error = excluded.ota_error,
       ws_ok = excluded.ws_ok,
       ws_error = excluded.ws_error,
       latency_ms = excluded.latency_ms,
       checked_at = excluded.checked_at,
       consecutive_failures = excluded.consecutive_failures,
       circuit_open = excluded.circuit_open,
       circuit_opened_at = excluded.circuit_opened_at,
       last_alerted_at = excluded.last_alerted_at,
       last_alerted_error = excluded.last_alerted_error`
  ).run(
    r.connectionId,
    r.botId,
    r.label,
    r.deviceId,
    r.ok ? 1 : 0,
    r.skippedActive ? 1 : 0,
    r.error ?? null,
    r.otaOk === undefined ? null : r.otaOk ? 1 : 0,
    r.otaError ?? null,
    r.wsOk === undefined ? null : r.wsOk ? 1 : 0,
    r.wsError ?? null,
    r.latencyMs ?? null,
    r.checkedAt,
    r.consecutiveFailures,
    r.circuitOpen ? 1 : 0,
    r.circuitOpenedAt ?? null,
    r.lastAlertedAt ?? null,
    r.lastAlertedError ?? null
  );
}

function migrateLegacyHealthStateIfNeeded(): void {
  const existingMeta = getSettingJson<HealthMonitorMeta>("health_meta");
  if (existingMeta) return;

  try {
    const raw = JSON.parse(
      fs.readFileSync(getLegacyHealthStateFile(), "utf8")
    ) as Partial<HealthMonitorState>;
    const meta: HealthMonitorMeta = {
      lastRunAt: typeof raw.lastRunAt === "number" ? raw.lastRunAt : null,
      lastDurationMs: typeof raw.lastDurationMs === "number" ? raw.lastDurationMs : null,
      lastAlertSentAt: typeof raw.lastAlertSentAt === "number" ? raw.lastAlertSentAt : null,
      lastAlertError: typeof raw.lastAlertError === "string" ? raw.lastAlertError : null,
    };
    setSettingJson("health_meta", meta);
    if (raw.results && typeof raw.results === "object") {
      const db = getDb();
      const existingConnIds = new Set(
        (db.prepare("SELECT id FROM bot_connections").all() as Array<{ id: string }>).map(
          (r) => r.id
        )
      );
      for (const item of Object.values(raw.results)) {
        if (item && existingConnIds.has(item.connectionId)) {
          upsertHealthRow(db, item);
        }
      }
    }
  } catch {
    setSettingJson("health_meta", {
      lastRunAt: null,
      lastDurationMs: null,
      lastAlertSentAt: null,
      lastAlertError: null,
    } satisfies HealthMonitorMeta);
  }
}

export function loadConnectionHealthMap(botId?: BotId): Record<string, ConnectionHealthResult> {
  migrateLegacyHealthStateIfNeeded();
  const db = getDb();
  const rows = botId
    ? (db
        .prepare("SELECT * FROM connection_health WHERE bot_id = ?")
        .all(botId) as Array<Record<string, unknown>>)
    : (db.prepare("SELECT * FROM connection_health").all() as Array<Record<string, unknown>>);

  const map: Record<string, ConnectionHealthResult> = {};
  for (const row of rows) {
    const parsed = rowToHealthResult(row);
    map[parsed.connectionId] = parsed;
  }
  return map;
}

export function loadHealthState(): HealthMonitorState {
  migrateLegacyHealthStateIfNeeded();
  const meta = getSettingJson<HealthMonitorMeta>("health_meta") ?? {
    lastRunAt: null,
    lastDurationMs: null,
    lastAlertSentAt: null,
    lastAlertError: null,
  };
  return {
    ...meta,
    results: loadConnectionHealthMap(),
  };
}

export function saveHealthState(state: HealthMonitorState): void {
  withTransaction((db) => {
    setSettingJson("health_meta", {
      lastRunAt: state.lastRunAt,
      lastDurationMs: state.lastDurationMs,
      lastAlertSentAt: state.lastAlertSentAt,
      lastAlertError: state.lastAlertError,
    } satisfies HealthMonitorMeta);

    const activeIds = new Set(Object.keys(state.results));
    const existingRows = db
      .prepare("SELECT connection_id FROM connection_health")
      .all() as Array<{ connection_id: string }>;
    for (const row of existingRows) {
      if (!activeIds.has(row.connection_id)) {
        db.prepare("DELETE FROM connection_health WHERE connection_id = ?").run(row.connection_id);
      }
    }

    const validConnIds = new Set(
      (db.prepare("SELECT id FROM bot_connections").all() as Array<{ id: string }>).map((r) => r.id)
    );
    for (const item of Object.values(state.results)) {
      if (validConnIds.has(item.connectionId)) {
        upsertHealthRow(db, item);
      }
    }
  });
}

/**
 * Records a live WebSocket handshake failure during a user chat session.
 * Opens the circuit breaker once consecutive failures reach the configured threshold.
 */
export function recordRealtimeHandshakeFailure(
  botId: BotId,
  conn: BotConnection,
  errorMessage: string
): { consecutiveFailures: number; circuitJustOpened: boolean; circuitOpen: boolean } {
  const threshold = loadGuardConfig().circuitBreakerThreshold;
  const db = getDb();
  const now = Date.now();

  const existingRow = db
    .prepare("SELECT * FROM connection_health WHERE connection_id = ?")
    .get(conn.id) as Record<string, unknown> | undefined;
  const prev = existingRow ? rowToHealthResult(existingRow) : undefined;

  const consecutiveFailures = (prev?.consecutiveFailures ?? 0) + 1;
  const wasOpen = Boolean(prev?.circuitOpen);
  const circuitOpen = wasOpen || consecutiveFailures >= threshold;
  const circuitJustOpened = !wasOpen && circuitOpen;

  const next: ConnectionHealthResult = {
    botId,
    connectionId: conn.id,
    label: conn.label,
    deviceId: conn.deviceId,
    ok: false,
    error: `WS: ${errorMessage}`,
    otaOk: prev?.otaOk,
    otaError: prev?.otaError,
    wsOk: false,
    wsError: errorMessage,
    checkedAt: now,
    consecutiveFailures,
    circuitOpen: circuitOpen || undefined,
    circuitOpenedAt: circuitOpen ? prev?.circuitOpenedAt ?? now : undefined,
    lastAlertedAt: prev?.lastAlertedAt,
    lastAlertedError: prev?.lastAlertedError,
  };

  try {
    upsertHealthRow(db, next);
  } catch {
    // Connection might have been deleted concurrently
  }

  return { consecutiveFailures, circuitJustOpened, circuitOpen };
}

/**
 * Marks a connection healthy after a successful live handshake (clears transient failure streak).
 */
export function recordRealtimeHandshakeSuccess(
  botId: BotId,
  conn: BotConnection,
  latencyMs?: number
): void {
  const db = getDb();
  const existingRow = db
    .prepare("SELECT * FROM connection_health WHERE connection_id = ?")
    .get(conn.id) as Record<string, unknown> | undefined;
  if (!existingRow) return;

  const prev = rowToHealthResult(existingRow);
  if (prev.ok && !prev.circuitOpen && prev.consecutiveFailures === 0) return;

  const next: ConnectionHealthResult = {
    ...prev,
    botId,
    label: conn.label,
    deviceId: conn.deviceId,
    ok: true,
    error: undefined,
    wsOk: true,
    wsError: undefined,
    latencyMs: latencyMs ?? prev.latencyMs,
    checkedAt: Date.now(),
    consecutiveFailures: 0,
    circuitOpen: undefined,
    circuitOpenedAt: undefined,
  };
  try {
    upsertHealthRow(db, next);
  } catch {
    // Ignore
  }
}

/** Resets a connection's circuit breaker and failure counter (e.g. from /admin). */
export function resetConnectionCircuit(connectionId: string): boolean {
  const db = getDb();
  const res = db
    .prepare(
      `UPDATE connection_health
       SET circuit_open = 0, circuit_opened_at = NULL, consecutive_failures = 0, ok = 1, error = NULL
       WHERE connection_id = ?`
    )
    .run(connectionId);
  return Number(res.changes) > 0;
}
