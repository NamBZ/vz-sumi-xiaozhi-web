import WebSocket, { type RawData } from "ws";
import { isValidHttpUrl, isValidWsUrl } from "../lib/device-identity";
import { decodeBinaryAudioFrame } from "../lib/ws-binary-framing";
import {
  BOT_IDS,
  OPUS_FRAME_DURATION_MS,
  UPLINK_SAMPLE_RATE,
  type BotConfig,
  type BotConnection,
  type BotId,
} from "../lib/xiaozhi-types";
import {
  getInflightHealthCheck,
  isConnectionInUse,
  registerSchedulerReload,
  setInflightHealthCheck,
} from "./active-connections";
import { loadAllBots } from "./bot-store";
import { getVnClock, getVnDateKey } from "./db";
import { checkOta } from "./ota-client";
import {
  getDailyConnectionStats,
  getDailyStats,
  getDayUptimeStats,
  loadGuardConfig,
  pruneOldLogs,
  recordHealthCheckLog,
} from "./stats-store";
import { escapeTelegramHtml, sendTelegramMessage, type TelegramSendResult } from "./telegram-client";
import {
  isTelegramConfigured,
  loadHealthState,
  loadTelegramConfig,
  saveHealthState,
  saveTelegramConfig,
  type ConnectionHealthResult,
  type HealthCheckMode,
  type HealthMonitorState,
} from "./telegram-store";

const WS_PROBE_TIMEOUT_MS = 10_000;
const MAX_CONCURRENCY = 4;
const STARTUP_DELAY_MS = 15_000;
const DAILY_SUMMARY_TICK_MS = 60_000;

function rawDataToBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (Array.isArray(data)) return Buffer.concat(data);
  return Buffer.from(data);
}

interface ProbeOutcome {
  ok: boolean;
  error?: string;
  latencyMs: number;
}

/**
 * Probes a XiaoZhi WebSocket endpoint by completing the protocol hello handshake
 * and immediately closing the socket cleanly.
 */
export function probeWebSocketConnection(conn: BotConnection): Promise<ProbeOutcome> {
  const startedAt = Date.now();
  const wsUrl = (conn.wsUrl || "").trim();

  if (!isValidWsUrl(wsUrl)) {
    return Promise.resolve({
      ok: false,
      error: "WebSocket URL trống hoặc không hợp lệ",
      latencyMs: 0,
    });
  }

  return new Promise<ProbeOutcome>((resolve) => {
    let settled = false;
    let ws: WebSocket | null = null;

    const finish = (ok: boolean, error?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (ws) {
        ws.removeAllListeners();
        try {
          if (ws.readyState === WebSocket.OPEN) {
            ws.close(1000, "healthcheck");
          } else {
            ws.terminate();
          }
        } catch {
          // Ignore teardown error
        }
        ws = null;
      }
      resolve({
        ok,
        error,
        latencyMs: Math.max(1, Date.now() - startedAt),
      });
    };

    const timer = setTimeout(() => {
      finish(false, `WebSocket không phản hồi hello trong ${WS_PROBE_TIMEOUT_MS / 1000}s`);
    }, WS_PROBE_TIMEOUT_MS);

    const headers: Record<string, string> = {
      "Protocol-Version": String(conn.protocolVersion),
      "Device-Id": conn.deviceId.trim().toLowerCase(),
      "Client-Id": conn.clientId.trim(),
    };
    const rawToken = (conn.wsToken || "").trim();
    if (rawToken.length > 0) {
      headers.Authorization = rawToken.includes(" ") ? rawToken : `Bearer ${rawToken}`;
    }

    try {
      ws = new WebSocket(wsUrl, {
        headers,
        handshakeTimeout: WS_PROBE_TIMEOUT_MS,
      });
    } catch (err) {
      finish(
        false,
        `Không thể khởi tạo WebSocket: ${err instanceof Error ? err.message : String(err)}`
      );
      return;
    }

    const handleText = (raw: string) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        return;
      }
      if (msg.type === "hello") {
        if (msg.transport === "websocket") {
          finish(true);
        } else {
          finish(false, `Server hello trả về transport không hợp lệ: ${String(msg.transport)}`);
        }
      } else if (msg.type === "alert") {
        const alertMsg =
          typeof msg.message === "string"
            ? msg.message
            : typeof msg.status === "string"
            ? msg.status
            : "Server trả về alert";
        finish(false, `Server alert: ${alertMsg}`);
      }
    };

    ws.on("open", () => {
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      const helloPayload = {
        type: "hello",
        version: conn.protocolVersion,
        features: {
          mcp: true,
          mcp_20260728: true,
          aec: false,
        },
        transport: "websocket",
        audio_params: {
          format: "opus",
          sample_rate: UPLINK_SAMPLE_RATE,
          channels: 1,
          frame_duration: OPUS_FRAME_DURATION_MS,
        },
      };
      try {
        ws.send(JSON.stringify(helloPayload));
      } catch (err) {
        finish(
          false,
          `Lỗi gửi hello: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    });

    ws.on("message", (data, isBinary) => {
      const buf = rawDataToBuffer(data);
      if (isBinary) {
        const frame = decodeBinaryAudioFrame(conn.protocolVersion, buf);
        if (frame && frame.type === 1 && frame.payload.length > 0) {
          handleText(frame.payload.toString("utf8"));
        }
      } else {
        handleText(buf.toString("utf8"));
      }
    });

    ws.on("unexpected-response", (_req, res) => {
      finish(false, `WebSocket bị từ chối (HTTP ${res.statusCode ?? "?"})`);
    });

    ws.on("error", (err) => {
      finish(false, `Lỗi kết nối WebSocket: ${err.message}`);
    });

    ws.on("close", (code, reasonBuf) => {
      const reason = reasonBuf.toString("utf8").trim();
      finish(
        false,
        `WebSocket đóng trước khi hoàn tất hello (code=${code}${reason ? `, ${reason}` : ""})`
      );
    });
  });
}

async function checkSingleConnection(
  bot: BotConfig,
  conn: BotConnection,
  checkMode: HealthCheckMode,
  circuitThreshold: number,
  prev: ConnectionHealthResult | undefined
): Promise<ConnectionHealthResult> {
  const checkedAt = Date.now();
  let otaOk: boolean | undefined;
  let otaError: string | undefined;
  let wsOk: boolean | undefined;
  let wsError: string | undefined;
  let latencyMs: number | undefined;
  let skippedActive = false;

  const shouldCheckOta = checkMode === "ota_and_ws" || checkMode === "ota_only";
  const shouldCheckWs = checkMode === "ota_and_ws" || checkMode === "ws_only";

  if (shouldCheckOta) {
    if (isValidHttpUrl(conn.otaUrl)) {
      const ota = await checkOta(bot, conn);
      if (!ota.ok) {
        otaOk = false;
        otaError = ota.error || `OTA HTTP ${ota.httpStatus}`;
      } else if (ota.activation?.code || ota.activation?.challenge) {
        otaOk = false;
        otaError = ota.activation.code
          ? `Chưa kích hoạt OTA (mã: ${ota.activation.code})`
          : "Thiết bị chưa kích hoạt hoặc đã bị gỡ trên OTA";
      } else {
        otaOk = true;
      }
    } else if (checkMode === "ota_only") {
      otaOk = false;
      otaError = "OTA URL trống hoặc không hợp lệ";
    }
  }

  if (shouldCheckWs) {
    if (isConnectionInUse(conn.id)) {
      wsOk = true;
      skippedActive = true;
    } else {
      const probe = await probeWebSocketConnection(conn);
      wsOk = probe.ok;
      latencyMs = probe.latencyMs;
      if (!probe.ok) {
        wsError = probe.error || "WebSocket kiểm tra thất bại";
      }
    }
  }

  const errors: string[] = [];
  if (otaOk === false && otaError) errors.push(`OTA: ${otaError}`);
  if (wsOk === false && wsError) errors.push(`WS: ${wsError}`);
  const ok = errors.length === 0;
  const error = errors.length > 0 ? errors.join(" | ") : undefined;

  const consecutiveFailures = ok ? 0 : (prev?.consecutiveFailures ?? 0) + 1;
  const circuitOpen = !ok && (Boolean(prev?.circuitOpen) || consecutiveFailures >= circuitThreshold);
  const circuitOpenedAt = circuitOpen ? prev?.circuitOpenedAt ?? checkedAt : undefined;

  return {
    botId: bot.id,
    connectionId: conn.id,
    label: conn.label,
    deviceId: conn.deviceId,
    ok,
    skippedActive: skippedActive || undefined,
    error,
    otaOk,
    otaError,
    wsOk,
    wsError,
    latencyMs,
    checkedAt,
    consecutiveFailures,
    circuitOpen: circuitOpen || undefined,
    circuitOpenedAt,
    lastAlertedAt: prev?.lastAlertedAt,
    lastAlertedError: prev?.lastAlertedError,
  };
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;

  async function runNext(): Promise<void> {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index]);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => runNext());
  await Promise.all(workers);
  return results;
}

function formatBotTag(botId: BotId): string {
  return botId === "en" ? "🇬🇧 EN" : "🇻🇳 VI";
}

function formatVnTimestamp(ts: number): string {
  const d = new Date(ts + 7 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} ${pad(
    d.getUTCDate()
  )}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
}

function formatVnShortTime(ts: number): string {
  const d = new Date(ts + 7 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

function formatDayDisplay(dayKey: string): string {
  const parts = dayKey.split("-");
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return dayKey;
}

function buildFailureAlertHtml(
  items: ConnectionHealthResult[],
  totalChecked: number,
  totalHealthy: number,
  now: number
): string {
  const header = [
    `🚨 <b>Cảnh báo kết nối Sumi lỗi (${items.length})</b>`,
    `Hoạt động: <b>${totalHealthy}/${totalChecked}</b> kết nối`,
    "",
  ];
  const footer = `\n🕒 <i>${escapeTelegramHtml(formatVnTimestamp(now))}</i>`;
  const lines: string[] = [...header];

  let omitted = 0;
  for (const item of items) {
    const cbTag = item.circuitOpen ? " · ⛔ <i>Tạm loại khỏi random</i>" : "";
    const entry =
      `• <b>[${formatBotTag(item.botId)}] ${escapeTelegramHtml(item.label)}</b>` +
      ` (<code>${escapeTelegramHtml(item.deviceId)}</code>)${cbTag}\n` +
      `  └ ${escapeTelegramHtml(item.error || "Lỗi không xác định")}`;

    const candidate = `${lines.join("\n")}\n${entry}${footer}`;
    if (candidate.length > 3850) {
      omitted += 1;
    } else {
      lines.push(entry);
    }
  }

  if (omitted > 0) {
    lines.push(`\n<i>...và ${omitted} kết nối lỗi khác.</i>`);
  }

  return `${lines.join("\n")}${footer}`;
}

function buildRecoveryAlertHtml(
  items: ConnectionHealthResult[],
  totalChecked: number,
  totalHealthy: number,
  now: number
): string {
  const lines: string[] = [
    `✅ <b>Kết nối Sumi đã khôi phục (${items.length})</b>`,
    `Hoạt động: <b>${totalHealthy}/${totalChecked}</b> kết nối`,
    "",
  ];
  const footer = `\n🕒 <i>${escapeTelegramHtml(formatVnTimestamp(now))}</i>`;

  let omitted = 0;
  for (const item of items) {
    const latency = item.latencyMs ? ` (${item.latencyMs}ms)` : "";
    const entry = `• <b>[${formatBotTag(item.botId)}] ${escapeTelegramHtml(item.label)}</b> (<code>${escapeTelegramHtml(item.deviceId)}</code>)${latency}`;
    if (`${lines.join("\n")}\n${entry}${footer}`.length > 3850) {
      omitted += 1;
    } else {
      lines.push(entry);
    }
  }

  if (omitted > 0) {
    lines.push(`\n<i>...và ${omitted} kết nối khác.</i>`);
  }

  return `${lines.join("\n")}${footer}`;
}

/** Sends an immediate non-blocking alert when a live chat failover trips a Circuit Breaker. */
export async function notifyCircuitBreakerOpened(
  botId: BotId,
  conn: BotConnection,
  reason: string,
  consecutiveFailures: number
): Promise<void> {
  const cfg = loadTelegramConfig();
  if (!cfg.enabled || !isTelegramConfigured(cfg)) return;

  const now = Date.now();
  const html = [
    "⛔ <b>Circuit Breaker kích hoạt — Tạm loại kết nối</b>",
    `• <b>[${formatBotTag(botId)}] ${escapeTelegramHtml(conn.label)}</b> (<code>${escapeTelegramHtml(conn.deviceId)}</code>)`,
    `• Lỗi liên tiếp: <b>${consecutiveFailures}</b> lần`,
    `• Lý do: ${escapeTelegramHtml(reason)}`,
    "• Hệ thống đã tự động failover người dùng sang kết nối khác và sẽ tự khôi phục khi health check báo OK.",
    `🕒 <i>${escapeTelegramHtml(formatVnTimestamp(now))}</i>`,
  ].join("\n");

  await sendTelegramMessage(cfg, html).catch(() => {});
}

export function buildDailySummaryHtml(day = getVnDateKey()): string {
  const stats = getDailyStats(day);
  const uptime = getDayUptimeStats(day);
  const connStats = getDailyConnectionStats(day);

  const topFailing = connStats
    .map((c) => ({
      ...c,
      totalErrors: c.healthChecksFailed + c.handshakeErrors,
    }))
    .filter((c) => c.totalErrors > 0)
    .sort((a, b) => b.totalErrors - a.totalErrors)
    .slice(0, 5);

  const uptimeLine =
    uptime.uptimePct !== null
      ? `🟢 Uptime kiểm tra: <b>${uptime.uptimePct}%</b> (${uptime.okChecks}/${uptime.totalChecks} lần)`
      : "🟢 Uptime kiểm tra: <i>Chưa có dữ liệu check hôm nay</i>";

  const peakTime = stats.peakOnlineAt ? ` (lúc ${formatVnShortTime(stats.peakOnlineAt)})` : "";

  const lines: string[] = [
    `📊 <b>Báo cáo tổng kết ngày ${escapeTelegramHtml(formatDayDisplay(day))} — Sumi</b>`,
    "",
    `💬 Tổng tin nhắn: <b>${stats.messagesTotal}</b> (Chữ: ${stats.messagesText} · Giọng nói: ${stats.messagesVoice})`,
    `🗣 Tổng phiên chat: <b>${stats.sessionsTotal}</b> (🇻🇳 VI: ${stats.sessionsVi} · 🇬🇧 EN: ${stats.sessionsEn})`,
    `👥 Online cao nhất: <b>${stats.peakOnline}</b> người${peakTime}`,
    uptimeLine,
    `🛡 Auto-failover: <b>${stats.failoversTotal}</b> · Chặn spam IP: <b>${stats.rateLimitedTotal}</b> · Ngắt idle: <b>${stats.idleDisconnectsTotal}</b>`,
  ];

  if (topFailing.length > 0) {
    lines.push("", "⚠️ <b>Kết nối hay lỗi nhất hôm nay:</b>");
    for (const c of topFailing) {
      lines.push(
        `• <b>[${formatBotTag(c.botId)}] ${escapeTelegramHtml(c.label)}</b> — <b>${c.totalErrors}</b> lỗi (health: ${c.healthChecksFailed}, handshake: ${c.handshakeErrors})`
      );
    }
  } else {
    lines.push("", "✨ Không ghi nhận kết nối nào bị lỗi trong ngày!");
  }

  lines.push(`\n🕒 <i>${escapeTelegramHtml(formatVnTimestamp(Date.now()))}</i>`);
  return lines.join("\n");
}

export async function sendDailySummaryNow(
  day = getVnDateKey(),
  markSent = false
): Promise<TelegramSendResult & { day: string }> {
  const cfg = loadTelegramConfig();
  if (!isTelegramConfigured(cfg)) {
    return {
      ok: false,
      day,
      error: "Chưa cấu hình Bot Token hoặc Chat ID trong phần Telegram.",
    };
  }

  const html = buildDailySummaryHtml(day);
  const res = await sendTelegramMessage(cfg, html);
  if (res.ok && markSent) {
    saveTelegramConfig({ lastDailySummaryDate: day });
  }
  return { ...res, day };
}

export interface HealthCheckRunSummary {
  state: HealthMonitorState;
  totalChecked: number;
  healthyCount: number;
  failedCount: number;
  alertedCount: number;
  recoveredCount: number;
  telegramSent: boolean;
  telegramError?: string;
}

export interface RunHealthCheckOptions {
  sendAlerts?: boolean;
  forceAlertFailures?: boolean;
}

export async function runHealthCheckCycle(
  options: RunHealthCheckOptions = {}
): Promise<HealthCheckRunSummary> {
  const inflight = getInflightHealthCheck<HealthCheckRunSummary>();
  if (inflight) {
    return inflight;
  }

  const job = executeHealthCheckCycle(options).finally(() => {
    setInflightHealthCheck(null);
  });
  setInflightHealthCheck(job);
  return job;
}

async function executeHealthCheckCycle(
  options: RunHealthCheckOptions
): Promise<HealthCheckRunSummary> {
  const startedAt = Date.now();
  const cfg = loadTelegramConfig();
  const guard = loadGuardConfig();
  const prevState = loadHealthState();
  const bots = loadAllBots();

  const targets: { bot: BotConfig; conn: BotConnection }[] = [];
  for (const id of BOT_IDS) {
    const bot = bots[id];
    if (!bot.enabled) continue;
    for (const conn of bot.connections) {
      if (!conn.enabled) continue;
      targets.push({ bot, conn });
    }
  }

  const checkedList = await mapWithConcurrency(targets, MAX_CONCURRENCY, ({ bot, conn }) =>
    checkSingleConnection(
      bot,
      conn,
      cfg.checkMode,
      guard.circuitBreakerThreshold,
      prevState.results[conn.id]
    )
  );

  const finishedAt = Date.now();
  const nextResults: Record<string, ConnectionHealthResult> = {};
  const toAlert: ConnectionHealthResult[] = [];
  const toRecover: ConnectionHealthResult[] = [];
  const cooldownMs = cfg.alertCooldownMinutes * 60_000;

  let healthyCount = 0;
  let failedCount = 0;

  for (const res of checkedList) {
    recordHealthCheckLog({
      connectionId: res.connectionId,
      botId: res.botId,
      label: res.label,
      ok: res.ok,
      latencyMs: res.latencyMs,
      error: res.error,
      checkedAt: res.checkedAt,
    });

    const prev = prevState.results[res.connectionId];
    if (res.ok) {
      healthyCount += 1;
      if (prev && !prev.ok && (prev.lastAlertedAt || prev.circuitOpen)) {
        toRecover.push(res);
      }
      res.lastAlertedAt = undefined;
      res.lastAlertedError = undefined;
    } else {
      failedCount += 1;
      const isNewFailure = !prev || prev.ok;
      const circuitJustTripped = Boolean(res.circuitOpen && !prev?.circuitOpen);
      const errorChanged = Boolean(prev && !prev.ok && prev.lastAlertedError !== res.error);
      const cooldownElapsed =
        !prev?.lastAlertedAt || finishedAt - prev.lastAlertedAt >= cooldownMs;

      if (
        options.forceAlertFailures ||
        isNewFailure ||
        circuitJustTripped ||
        errorChanged ||
        cooldownElapsed
      ) {
        toAlert.push(res);
      }
    }
    nextResults[res.connectionId] = res;
  }

  const shouldSend = options.sendAlerts !== false && isTelegramConfigured(cfg);
  let telegramSent = false;
  let telegramError: string | undefined;
  let lastAlertSentAt = prevState.lastAlertSentAt;
  let lastAlertError: string | null = prevState.lastAlertError;

  if (shouldSend && toAlert.length > 0) {
    const html = buildFailureAlertHtml(toAlert, checkedList.length, healthyCount, finishedAt);
    const sendRes = await sendTelegramMessage(cfg, html);
    if (sendRes.ok) {
      telegramSent = true;
      lastAlertSentAt = finishedAt;
      lastAlertError = null;
      for (const item of toAlert) {
        item.lastAlertedAt = finishedAt;
        item.lastAlertedError = item.error;
      }
    } else {
      telegramError = sendRes.error;
      lastAlertError = sendRes.error || "Không gửi được cảnh báo Telegram";
    }
  }

  if (shouldSend && cfg.notifyOnRecovery && toRecover.length > 0) {
    const html = buildRecoveryAlertHtml(toRecover, checkedList.length, healthyCount, finishedAt);
    const sendRes = await sendTelegramMessage(cfg, html);
    if (sendRes.ok) {
      telegramSent = true;
      lastAlertSentAt = finishedAt;
      if (!telegramError) lastAlertError = null;
    } else if (!telegramError) {
      telegramError = sendRes.error;
      lastAlertError = sendRes.error || "Không gửi được thông báo khôi phục Telegram";
    }
  }

  const nextState: HealthMonitorState = {
    lastRunAt: finishedAt,
    lastDurationMs: Math.max(1, finishedAt - startedAt),
    lastAlertSentAt,
    lastAlertError,
    results: nextResults,
  };
  saveHealthState(nextState);
  pruneOldLogs(14);

  return {
    state: nextState,
    totalChecked: checkedList.length,
    healthyCount,
    failedCount,
    alertedCount: telegramSent ? toAlert.length : 0,
    recoveredCount: telegramSent && cfg.notifyOnRecovery ? toRecover.length : 0,
    telegramSent,
    telegramError,
  };
}

let schedulerTimer: NodeJS.Timeout | null = null;
let dailySummaryTimer: NodeJS.Timeout | null = null;
let dailySummarySending = false;

function clearSchedulerTimer(): void {
  if (schedulerTimer) {
    clearTimeout(schedulerTimer);
    schedulerTimer = null;
  }
}

function scheduleNextRun(delayOverrideMs?: number): void {
  clearSchedulerTimer();
  const cfg = loadTelegramConfig();
  if (!cfg.enabled) {
    return;
  }

  const delayMs =
    typeof delayOverrideMs === "number"
      ? delayOverrideMs
      : Math.max(60_000, cfg.intervalMinutes * 60_000);

  schedulerTimer = setTimeout(async () => {
    schedulerTimer = null;
    const latest = loadTelegramConfig();
    if (!latest.enabled) return;

    try {
      const summary = await runHealthCheckCycle({ sendAlerts: true });
      if (summary.failedCount > 0) {
        console.warn(
          `[HealthMonitor] Checked ${summary.totalChecked} connections: ${summary.failedCount} failed` +
            (summary.telegramSent
              ? ` (Telegram alerted: ${summary.alertedCount})`
              : summary.telegramError
              ? ` (Telegram error: ${summary.telegramError})`
              : "")
        );
      }
    } catch (err) {
      console.error(
        "[HealthMonitor] Unexpected check error:",
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      scheduleNextRun();
    }
  }, delayMs);
}

async function checkDailySummarySchedule(): Promise<void> {
  if (dailySummarySending) return;
  const cfg = loadTelegramConfig();
  if (!cfg.dailySummaryEnabled || !isTelegramConfigured(cfg)) return;

  const { day, hhmm } = getVnClock();
  if (cfg.lastDailySummaryDate === day) return;
  if (hhmm < cfg.dailySummaryTime) return;

  dailySummarySending = true;
  try {
    const res = await sendDailySummaryNow(day, true);
    if (res.ok) {
      console.log(`[HealthMonitor] Sent daily Telegram summary for ${day}`);
    } else {
      console.warn(`[HealthMonitor] Daily Telegram summary failed: ${res.error}`);
    }
  } catch (err) {
    console.error(
      "[HealthMonitor] Daily summary error:",
      err instanceof Error ? err.message : String(err)
    );
  } finally {
    dailySummarySending = false;
  }
}

/**
 * Starts the periodic connection health monitor & daily summary scheduler inside server.ts
 * and registers a reload hook so admin updates take effect immediately without restarting.
 */
export function startHealthMonitorScheduler(): void {
  const rescheduleFromConfig = () => {
    const cfg = loadTelegramConfig();
    if (!cfg.enabled) {
      clearSchedulerTimer();
      console.log("> Health monitor paused");
    } else {
      const state = loadHealthState();
      const intervalMs = Math.max(60_000, cfg.intervalMinutes * 60_000);
      const elapsed = state.lastRunAt ? Date.now() - state.lastRunAt : Infinity;
      const nextDelay =
        elapsed >= intervalMs ? STARTUP_DELAY_MS : Math.max(5_000, intervalMs - elapsed);

      console.log(
        `> Health monitor active (interval: ${cfg.intervalMinutes}m, mode: ${cfg.checkMode})`
      );
      scheduleNextRun(nextDelay);
    }

    if (cfg.dailySummaryEnabled && isTelegramConfigured(cfg)) {
      console.log(`> Daily Telegram summary scheduled at ${cfg.dailySummaryTime} (UTC+7)`);
    }
  };

  registerSchedulerReload(rescheduleFromConfig);
  rescheduleFromConfig();

  if (!dailySummaryTimer) {
    dailySummaryTimer = setInterval(() => {
      void checkDailySummarySchedule();
    }, DAILY_SUMMARY_TICK_MS);
  }
}
