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
import { checkOta } from "./ota-client";
import { escapeTelegramHtml, sendTelegramMessage } from "./telegram-client";
import {
  isTelegramConfigured,
  loadHealthState,
  loadTelegramConfig,
  saveHealthState,
  type ConnectionHealthResult,
  type HealthCheckMode,
  type HealthMonitorState,
} from "./telegram-store";

const WS_PROBE_TIMEOUT_MS = 10_000;
const MAX_CONCURRENCY = 4;
const STARTUP_DELAY_MS = 15_000;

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
          finish(false, `Server hello trả về transport không hỗ trợ: ${String(msg.transport)}`);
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
      // A live user chat session is currently connected on this device; do not kick it off.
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
    consecutiveFailures: ok ? 0 : (prev?.consecutiveFailures ?? 0) + 1,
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

function formatTimestamp(ts: number): string {
  try {
    return new Date(ts).toLocaleString("vi-VN", {
      hour12: false,
      timeZone: "Asia/Ho_Chi_Minh",
    });
  } catch {
    return new Date(ts).toISOString();
  }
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
  const footer = `\n🕒 <i>${escapeTelegramHtml(formatTimestamp(now))}</i>`;
  const lines: string[] = [...header];

  let omitted = 0;
  for (const item of items) {
    const entry =
      `• <b>[${formatBotTag(item.botId)}] ${escapeTelegramHtml(item.label)}</b>` +
      ` (<code>${escapeTelegramHtml(item.deviceId)}</code>)\n` +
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
  const footer = `\n🕒 <i>${escapeTelegramHtml(formatTimestamp(now))}</i>`;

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
    checkSingleConnection(bot, conn, cfg.checkMode, prevState.results[conn.id])
  );

  const finishedAt = Date.now();
  const nextResults: Record<string, ConnectionHealthResult> = {};
  const toAlert: ConnectionHealthResult[] = [];
  const toRecover: ConnectionHealthResult[] = [];
  const cooldownMs = cfg.alertCooldownMinutes * 60_000;

  let healthyCount = 0;
  let failedCount = 0;

  for (const res of checkedList) {
    const prev = prevState.results[res.connectionId];
    if (res.ok) {
      healthyCount += 1;
      if (prev && !prev.ok && prev.lastAlertedAt) {
        toRecover.push(res);
      }
      // Clear previous alert marker once recovered
      res.lastAlertedAt = undefined;
      res.lastAlertedError = undefined;
    } else {
      failedCount += 1;
      const isNewFailure = !prev || prev.ok;
      const errorChanged = Boolean(prev && !prev.ok && prev.lastAlertedError !== res.error);
      const cooldownElapsed =
        !prev?.lastAlertedAt || finishedAt - prev.lastAlertedAt >= cooldownMs;

      if (options.forceAlertFailures || isNewFailure || errorChanged || cooldownElapsed) {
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

/**
 * Starts the periodic connection health monitor inside server.ts and registers
 * a reload hook so admin updates take effect immediately without restarting.
 */
export function startHealthMonitorScheduler(): void {
  const rescheduleFromConfig = () => {
    const cfg = loadTelegramConfig();
    if (!cfg.enabled) {
      clearSchedulerTimer();
      console.log("> Health monitor paused");
      return;
    }

    const state = loadHealthState();
    const intervalMs = Math.max(60_000, cfg.intervalMinutes * 60_000);
    const elapsed = state.lastRunAt ? Date.now() - state.lastRunAt : Infinity;
    const nextDelay =
      elapsed >= intervalMs ? STARTUP_DELAY_MS : Math.max(5_000, intervalMs - elapsed);

    console.log(
      `> Health monitor active (interval: ${cfg.intervalMinutes}m, mode: ${cfg.checkMode})`
    );
    scheduleNextRun(nextDelay);
  };

  registerSchedulerReload(rescheduleFromConfig);
  rescheduleFromConfig();
}
