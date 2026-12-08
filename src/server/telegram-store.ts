import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { BotId } from "../lib/xiaozhi-types";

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
  lastAlertedAt?: number;
  lastAlertedError?: string;
}

export interface HealthMonitorState {
  lastRunAt: number | null;
  lastDurationMs: number | null;
  lastAlertSentAt: number | null;
  lastAlertError: string | null;
  results: Record<string, ConnectionHealthResult>;
}

function getDataDir(): string {
  return process.env.XIAOZHI_DATA_DIR || path.join(process.cwd(), "data");
}

function getTelegramFile(): string {
  return path.join(getDataDir(), "telegram.json");
}

function getHealthStateFile(): string {
  return path.join(getDataDir(), "health-state.json");
}

function atomicWriteJson(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const suffix = `${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString("hex")}`;
  const tmp = `${filePath}.${suffix}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmp, filePath);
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
    updatedAt: Date.now(),
  };
}

function isValidCheckMode(v: unknown): v is HealthCheckMode {
  return v === "ota_and_ws" || v === "ws_only" || v === "ota_only";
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
  return null;
}

export function loadTelegramConfig(): TelegramConfig {
  try {
    const raw = JSON.parse(fs.readFileSync(getTelegramFile(), "utf8")) as unknown;
    return normalizeTelegramConfig(raw);
  } catch {
    return createDefaultTelegramConfig();
  }
}

export function saveTelegramConfig(patch: TelegramConfigUpdate): TelegramConfig {
  const current = loadTelegramConfig();
  const next = normalizeTelegramConfig({
    ...current,
    ...patch,
    updatedAt: Date.now(),
  });
  atomicWriteJson(getTelegramFile(), next);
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

export function loadHealthState(): HealthMonitorState {
  try {
    const raw = JSON.parse(fs.readFileSync(getHealthStateFile(), "utf8")) as Partial<HealthMonitorState>;
    if (!raw || typeof raw !== "object") return createDefaultHealthState();
    return {
      lastRunAt: typeof raw.lastRunAt === "number" ? raw.lastRunAt : null,
      lastDurationMs: typeof raw.lastDurationMs === "number" ? raw.lastDurationMs : null,
      lastAlertSentAt: typeof raw.lastAlertSentAt === "number" ? raw.lastAlertSentAt : null,
      lastAlertError: typeof raw.lastAlertError === "string" ? raw.lastAlertError : null,
      results:
        raw.results && typeof raw.results === "object" && !Array.isArray(raw.results)
          ? raw.results
          : {},
    };
  } catch {
    return createDefaultHealthState();
  }
}

export function saveHealthState(state: HealthMonitorState): void {
  atomicWriteJson(getHealthStateFile(), state);
}
