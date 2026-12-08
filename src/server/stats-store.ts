import type { BotId } from "../lib/xiaozhi-types";
import { getDb, getSettingJson, getVnClock, getVnDateKey, setSettingJson } from "./db";

export interface GuardConfig {
  maxWsPerIp: number;
  maxMessagesPerMinute: number;
  idleTimeoutSeconds: number;
  circuitBreakerThreshold: number;
  updatedAt: number;
}

export type GuardConfigUpdate = Partial<Omit<GuardConfig, "updatedAt">>;

export function createDefaultGuardConfig(): GuardConfig {
  return {
    maxWsPerIp: 3,
    maxMessagesPerMinute: 24,
    idleTimeoutSeconds: 300,
    circuitBreakerThreshold: 3,
    updatedAt: Date.now(),
  };
}

function normalizeGuardConfig(raw: unknown): GuardConfig {
  const base = createDefaultGuardConfig();
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Partial<GuardConfig>;

  const clampInt = (v: unknown, min: number, max: number, fallback: number) =>
    typeof v === "number" && Number.isFinite(v)
      ? Math.max(min, Math.min(max, Math.round(v)))
      : fallback;

  return {
    maxWsPerIp: clampInt(r.maxWsPerIp, 1, 50, base.maxWsPerIp),
    maxMessagesPerMinute: clampInt(r.maxMessagesPerMinute, 5, 300, base.maxMessagesPerMinute),
    idleTimeoutSeconds: clampInt(r.idleTimeoutSeconds, 0, 3600, base.idleTimeoutSeconds),
    circuitBreakerThreshold: clampInt(
      r.circuitBreakerThreshold,
      1,
      20,
      base.circuitBreakerThreshold
    ),
    updatedAt: typeof r.updatedAt === "number" ? r.updatedAt : base.updatedAt,
  };
}

export function validateGuardUpdate(update: GuardConfigUpdate): string | null {
  if (
    update.maxWsPerIp !== undefined &&
    (!Number.isInteger(update.maxWsPerIp) || update.maxWsPerIp < 1 || update.maxWsPerIp > 50)
  ) {
    return "Giới hạn kết nối WS / IP phải từ 1 đến 50";
  }
  if (
    update.maxMessagesPerMinute !== undefined &&
    (!Number.isInteger(update.maxMessagesPerMinute) ||
      update.maxMessagesPerMinute < 5 ||
      update.maxMessagesPerMinute > 300)
  ) {
    return "Giới hạn tin nhắn / phút / IP phải từ 5 đến 300";
  }
  if (
    update.idleTimeoutSeconds !== undefined &&
    (!Number.isInteger(update.idleTimeoutSeconds) ||
      update.idleTimeoutSeconds < 0 ||
      update.idleTimeoutSeconds > 3600)
  ) {
    return "Thời gian ngắt phiên idle phải từ 0 đến 3600 giây (0 = tắt)";
  }
  if (
    update.circuitBreakerThreshold !== undefined &&
    (!Number.isInteger(update.circuitBreakerThreshold) ||
      update.circuitBreakerThreshold < 1 ||
      update.circuitBreakerThreshold > 20)
  ) {
    return "Ngưỡng Circuit Breaker phải từ 1 đến 20 lần lỗi liên tiếp";
  }
  return null;
}

export function loadGuardConfig(): GuardConfig {
  const stored = getSettingJson<GuardConfig>("guard");
  if (!stored) {
    const fresh = createDefaultGuardConfig();
    setSettingJson("guard", fresh);
    return fresh;
  }
  return normalizeGuardConfig(stored);
}

export function saveGuardConfig(patch: GuardConfigUpdate): GuardConfig {
  const current = loadGuardConfig();
  const next = normalizeGuardConfig({
    ...current,
    ...patch,
    updatedAt: Date.now(),
  });
  setSettingJson("guard", next);
  return next;
}

export interface DailyStatsSummary {
  day: string;
  sessionsTotal: number;
  sessionsVi: number;
  sessionsEn: number;
  messagesTotal: number;
  messagesText: number;
  messagesVoice: number;
  messagesVi: number;
  messagesEn: number;
  failoversTotal: number;
  rateLimitedTotal: number;
  idleDisconnectsTotal: number;
  peakOnline: number;
  peakOnlineAt: number | null;
}

export interface DailyConnectionStat {
  connectionId: string;
  botId: BotId;
  label: string;
  sessionsCount: number;
  messagesCount: number;
  handshakeErrors: number;
  healthChecksTotal: number;
  healthChecksFailed: number;
}

export interface HourlyActivityPoint {
  hour: number;
  label: string;
  sessionsCount: number;
  messagesCount: number;
  peakOnline: number;
}

export interface UptimeBucket {
  hourStart: number;
  label: string;
  totalChecks: number;
  okChecks: number;
  uptimePct: number | null;
  avgLatencyMs: number | null;
}

export interface ConnectionUptimeSummary {
  connectionId: string;
  totalChecks24h: number;
  okChecks24h: number;
  uptimePct24h: number | null;
  avgLatencyMs24h: number | null;
  recentChecks: Array<{ ok: boolean; checkedAt: number; latencyMs: number | null }>;
}

function ensureDailyRow(day: string, now: number): void {
  const db = getDb();
  db.prepare(
    `INSERT OR IGNORE INTO daily_stats (day, updated_at) VALUES (?, ?)`
  ).run(day, now);
}

function ensureHourlyRow(day: string, hour: number): void {
  const db = getDb();
  db.prepare(
    `INSERT OR IGNORE INTO hourly_stats (day, hour) VALUES (?, ?)`
  ).run(day, hour);
}

function ensureDailyConnRow(
  day: string,
  connectionId: string,
  botId: BotId,
  label: string,
  now: number
): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO daily_connection_stats (day, connection_id, bot_id, label, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(day, connection_id) DO UPDATE SET label = excluded.label, updated_at = excluded.updated_at`
  ).run(day, connectionId, botId, label, now);
}

export function recordChatSession(botId: BotId, connectionId: string, label: string): void {
  const now = Date.now();
  const { day, hour } = getVnClock(now);
  const db = getDb();
  ensureDailyRow(day, now);
  ensureHourlyRow(day, hour);
  ensureDailyConnRow(day, connectionId, botId, label, now);

  const botCol = botId === "en" ? "sessions_en" : "sessions_vi";
  db.prepare(
    `UPDATE daily_stats
     SET sessions_total = sessions_total + 1,
         ${botCol} = ${botCol} + 1,
         updated_at = ?
     WHERE day = ?`
  ).run(now, day);

  db.prepare(
    `UPDATE hourly_stats
     SET sessions_count = sessions_count + 1
     WHERE day = ? AND hour = ?`
  ).run(day, hour);

  db.prepare(
    `UPDATE daily_connection_stats
     SET sessions_count = sessions_count + 1, updated_at = ?
     WHERE day = ? AND connection_id = ?`
  ).run(now, day, connectionId);
}

export function recordChatMessage(
  botId: BotId,
  connectionId: string,
  label: string,
  source: "text" | "voice"
): void {
  const now = Date.now();
  const { day, hour } = getVnClock(now);
  const db = getDb();
  ensureDailyRow(day, now);
  ensureHourlyRow(day, hour);
  if (connectionId) {
    ensureDailyConnRow(day, connectionId, botId, label, now);
  }

  const botCol = botId === "en" ? "messages_en" : "messages_vi";
  const srcCol = source === "voice" ? "messages_voice" : "messages_text";
  db.prepare(
    `UPDATE daily_stats
     SET messages_total = messages_total + 1,
         ${srcCol} = ${srcCol} + 1,
         ${botCol} = ${botCol} + 1,
         updated_at = ?
     WHERE day = ?`
  ).run(now, day);

  db.prepare(
    `UPDATE hourly_stats
     SET messages_count = messages_count + 1
     WHERE day = ? AND hour = ?`
  ).run(day, hour);

  if (connectionId) {
    db.prepare(
      `UPDATE daily_connection_stats
       SET messages_count = messages_count + 1, updated_at = ?
       WHERE day = ? AND connection_id = ?`
    ).run(now, day, connectionId);
  }
}

export function recordPeakOnline(currentTotalOnline: number): void {
  if (currentTotalOnline <= 0) return;
  const now = Date.now();
  const { day, hour } = getVnClock(now);
  const db = getDb();
  ensureDailyRow(day, now);
  ensureHourlyRow(day, hour);

  db.prepare(
    `UPDATE daily_stats
     SET peak_online = ?, peak_online_at = ?, updated_at = ?
     WHERE day = ? AND ? > peak_online`
  ).run(currentTotalOnline, now, now, day, currentTotalOnline);

  db.prepare(
    `UPDATE hourly_stats
     SET peak_online = ?
     WHERE day = ? AND hour = ? AND ? > peak_online`
  ).run(currentTotalOnline, day, hour, currentTotalOnline);
}

export function recordFailoverEvent(): void {
  const now = Date.now();
  const day = getVnDateKey(now);
  const db = getDb();
  ensureDailyRow(day, now);
  db.prepare(
    `UPDATE daily_stats
     SET failovers_total = failovers_total + 1, updated_at = ?
     WHERE day = ?`
  ).run(now, day);
}

export function recordRateLimitEvent(): void {
  const now = Date.now();
  const day = getVnDateKey(now);
  const db = getDb();
  ensureDailyRow(day, now);
  db.prepare(
    `UPDATE daily_stats
     SET rate_limited_total = rate_limited_total + 1, updated_at = ?
     WHERE day = ?`
  ).run(now, day);
}

export function recordIdleDisconnectEvent(): void {
  const now = Date.now();
  const day = getVnDateKey(now);
  const db = getDb();
  ensureDailyRow(day, now);
  db.prepare(
    `UPDATE daily_stats
     SET idle_disconnects_total = idle_disconnects_total + 1, updated_at = ?
     WHERE day = ?`
  ).run(now, day);
}

export function recordConnectionHandshakeErrorStat(
  botId: BotId,
  connectionId: string,
  label: string
): void {
  const now = Date.now();
  const day = getVnDateKey(now);
  const db = getDb();
  ensureDailyConnRow(day, connectionId, botId, label, now);
  db.prepare(
    `UPDATE daily_connection_stats
     SET handshake_errors = handshake_errors + 1, updated_at = ?
     WHERE day = ? AND connection_id = ?`
  ).run(now, day, connectionId);
}

export function recordHealthCheckLog(entry: {
  connectionId: string;
  botId: BotId;
  label: string;
  ok: boolean;
  latencyMs?: number;
  error?: string;
  checkedAt: number;
}): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO health_check_logs (connection_id, bot_id, label, ok, latency_ms, error, checked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    entry.connectionId,
    entry.botId,
    entry.label,
    entry.ok ? 1 : 0,
    entry.latencyMs ?? null,
    entry.error ?? null,
    entry.checkedAt
  );

  const day = getVnDateKey(entry.checkedAt);
  ensureDailyConnRow(day, entry.connectionId, entry.botId, entry.label, entry.checkedAt);
  db.prepare(
    `UPDATE daily_connection_stats
     SET health_checks_total = health_checks_total + 1,
         health_checks_failed = health_checks_failed + ?,
         updated_at = ?
     WHERE day = ? AND connection_id = ?`
  ).run(entry.ok ? 0 : 1, entry.checkedAt, day, entry.connectionId);
}

export function pruneOldLogs(retentionDays = 14): void {
  const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
  const db = getDb();
  db.prepare("DELETE FROM health_check_logs WHERE checked_at < ?").run(cutoff);
}

export function getDailyStats(day = getVnDateKey()): DailyStatsSummary {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM daily_stats WHERE day = ?")
    .get(day) as Record<string, unknown> | undefined;

  if (!row) {
    return {
      day,
      sessionsTotal: 0,
      sessionsVi: 0,
      sessionsEn: 0,
      messagesTotal: 0,
      messagesText: 0,
      messagesVoice: 0,
      messagesVi: 0,
      messagesEn: 0,
      failoversTotal: 0,
      rateLimitedTotal: 0,
      idleDisconnectsTotal: 0,
      peakOnline: 0,
      peakOnlineAt: null,
    };
  }

  return {
    day,
    sessionsTotal: Number(row.sessions_total || 0),
    sessionsVi: Number(row.sessions_vi || 0),
    sessionsEn: Number(row.sessions_en || 0),
    messagesTotal: Number(row.messages_total || 0),
    messagesText: Number(row.messages_text || 0),
    messagesVoice: Number(row.messages_voice || 0),
    messagesVi: Number(row.messages_vi || 0),
    messagesEn: Number(row.messages_en || 0),
    failoversTotal: Number(row.failovers_total || 0),
    rateLimitedTotal: Number(row.rate_limited_total || 0),
    idleDisconnectsTotal: Number(row.idle_disconnects_total || 0),
    peakOnline: Number(row.peak_online || 0),
    peakOnlineAt: typeof row.peak_online_at === "number" ? row.peak_online_at : null,
  };
}

export function getDailyConnectionStats(day = getVnDateKey()): DailyConnectionStat[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT connection_id, bot_id, label, sessions_count, messages_count,
              handshake_errors, health_checks_total, health_checks_failed
       FROM daily_connection_stats
       WHERE day = ?`
    )
    .all(day) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    connectionId: String(r.connection_id),
    botId: r.bot_id === "en" ? "en" : "vi",
    label: String(r.label),
    sessionsCount: Number(r.sessions_count || 0),
    messagesCount: Number(r.messages_count || 0),
    handshakeErrors: Number(r.handshake_errors || 0),
    healthChecksTotal: Number(r.health_checks_total || 0),
    healthChecksFailed: Number(r.health_checks_failed || 0),
  }));
}

export function getHourlyActivity(day = getVnDateKey()): HourlyActivityPoint[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT hour, sessions_count, messages_count, peak_online
       FROM hourly_stats WHERE day = ?`
    )
    .all(day) as Array<Record<string, unknown>>;
  const byHour = new Map<number, Record<string, unknown>>();
  for (const r of rows) {
    byHour.set(Number(r.hour), r);
  }

  const out: HourlyActivityPoint[] = [];
  for (let h = 0; h < 24; h += 1) {
    const r = byHour.get(h);
    out.push({
      hour: h,
      label: `${String(h).padStart(2, "0")}:00`,
      sessionsCount: Number(r?.sessions_count || 0),
      messagesCount: Number(r?.messages_count || 0),
      peakOnline: Number(r?.peak_online || 0),
    });
  }
  return out;
}

export function getUptime24hReport(now = Date.now()): {
  overallPct: number | null;
  totalChecks: number;
  okChecks: number;
  hourlyBuckets: UptimeBucket[];
  byConnection: Record<string, ConnectionUptimeSummary>;
} {
  const db = getDb();
  const HOUR_MS = 60 * 60 * 1000;
  // Align end bucket to current UTC hour boundary (Vietnam UTC+7 is an integer hour offset)
  const currentHourStart = Math.floor(now / HOUR_MS) * HOUR_MS;
  const startWindow = currentHourStart - 23 * HOUR_MS;

  const rows = db
    .prepare(
      `SELECT connection_id, ok, latency_ms, checked_at
       FROM health_check_logs
       WHERE checked_at >= ?
       ORDER BY checked_at ASC`
    )
    .all(startWindow) as Array<{
    connection_id: string;
    ok: number;
    latency_ms: number | null;
    checked_at: number;
  }>;

  const bucketAcc = Array.from({ length: 24 }, (_, idx) => {
    const hourStart = startWindow + idx * HOUR_MS;
    const vnHour = new Date(hourStart + 7 * HOUR_MS).getUTCHours();
    return {
      hourStart,
      label: `${String(vnHour).padStart(2, "0")}:00`,
      total: 0,
      ok: 0,
      latencySum: 0,
      latencyCount: 0,
    };
  });

  const connAcc = new Map<
    string,
    {
      total: number;
      ok: number;
      latencySum: number;
      latencyCount: number;
      recent: Array<{ ok: boolean; checkedAt: number; latencyMs: number | null }>;
    }
  >();

  let totalChecks = 0;
  let okChecks = 0;

  for (const row of rows) {
    const isOk = row.ok === 1;
    totalChecks += 1;
    if (isOk) okChecks += 1;

    const bucketIdx = Math.floor((row.checked_at - startWindow) / HOUR_MS);
    if (bucketIdx >= 0 && bucketIdx < 24) {
      const b = bucketAcc[bucketIdx];
      b.total += 1;
      if (isOk) b.ok += 1;
      if (typeof row.latency_ms === "number" && row.latency_ms > 0) {
        b.latencySum += row.latency_ms;
        b.latencyCount += 1;
      }
    }

    let c = connAcc.get(row.connection_id);
    if (!c) {
      c = { total: 0, ok: 0, latencySum: 0, latencyCount: 0, recent: [] };
      connAcc.set(row.connection_id, c);
    }
    c.total += 1;
    if (isOk) c.ok += 1;
    if (typeof row.latency_ms === "number" && row.latency_ms > 0) {
      c.latencySum += row.latency_ms;
      c.latencyCount += 1;
    }
    c.recent.push({
      ok: isOk,
      checkedAt: row.checked_at,
      latencyMs: row.latency_ms,
    });
    if (c.recent.length > 12) {
      c.recent.shift();
    }
  }

  const hourlyBuckets: UptimeBucket[] = bucketAcc.map((b) => ({
    hourStart: b.hourStart,
    label: b.label,
    totalChecks: b.total,
    okChecks: b.ok,
    uptimePct: b.total > 0 ? Math.round((b.ok / b.total) * 1000) / 10 : null,
    avgLatencyMs: b.latencyCount > 0 ? Math.round(b.latencySum / b.latencyCount) : null,
  }));

  const byConnection: Record<string, ConnectionUptimeSummary> = {};
  for (const [connectionId, c] of connAcc.entries()) {
    byConnection[connectionId] = {
      connectionId,
      totalChecks24h: c.total,
      okChecks24h: c.ok,
      uptimePct24h: c.total > 0 ? Math.round((c.ok / c.total) * 1000) / 10 : null,
      avgLatencyMs24h: c.latencyCount > 0 ? Math.round(c.latencySum / c.latencyCount) : null,
      recentChecks: c.recent,
    };
  }

  return {
    overallPct: totalChecks > 0 ? Math.round((okChecks / totalChecks) * 1000) / 10 : null,
    totalChecks,
    okChecks,
    hourlyBuckets,
    byConnection,
  };
}

export function getDayUptimeStats(day = getVnDateKey()): {
  totalChecks: number;
  okChecks: number;
  uptimePct: number | null;
} {
  const connStats = getDailyConnectionStats(day);
  let total = 0;
  let failed = 0;
  for (const c of connStats) {
    total += c.healthChecksTotal;
    failed += c.healthChecksFailed;
  }
  const ok = Math.max(0, total - failed);
  return {
    totalChecks: total,
    okChecks: ok,
    uptimePct: total > 0 ? Math.round((ok / total) * 1000) / 10 : null,
  };
}
