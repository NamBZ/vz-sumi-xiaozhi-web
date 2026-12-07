import fs from "node:fs";
import path from "node:path";
import {
  generateClientUuid,
  generateMacAddress,
  isValidHttpUrl,
  isValidMac,
  isValidUuid,
  isValidWsUrl,
} from "../lib/device-identity";
import {
  BOT_IDS,
  DEFAULT_BOARD_NAME,
  DEFAULT_FIRMWARE_VERSION,
  DEFAULT_MAX_TEXT_LENGTH,
  DEFAULT_OTA_URL,
  type BotConfig,
  type BotId,
  type ProtocolVersion,
  type PublicBotInfo,
} from "../lib/xiaozhi-types";

/**
 * Bot configuration persisted on the server (never sent to public clients).
 * Both the Next.js API routes and the custom WebSocket bridge run in the same
 * Node process but in separate module graphs, so the JSON file is the single
 * source of truth and is re-read on each access.
 */
const DATA_DIR = process.env.XIAOZHI_DATA_DIR || path.join(process.cwd(), "data");
const STORE_FILE = path.join(DATA_DIR, "bots.json");

const BOT_DEFAULTS: Record<BotId, Pick<BotConfig, "displayName" | "language" | "greeting" | "boardName">> = {
  vi: {
    displayName: "Tiểu Trí",
    language: "vi-VN",
    greeting: "Xin chào! Mình là Tiểu Trí. Bạn muốn nói chuyện gì hôm nay?",
    boardName: `${DEFAULT_BOARD_NAME}-vi`,
  },
  en: {
    displayName: "XiaoZhi",
    language: "en-US",
    greeting: "Hi there! I'm XiaoZhi. What would you like to talk about?",
    boardName: `${DEFAULT_BOARD_NAME}-en`,
  },
};

function createDefaultBot(id: BotId): BotConfig {
  return {
    id,
    ...BOT_DEFAULTS[id],
    enabled: true,
    otaUrl: DEFAULT_OTA_URL,
    deviceId: generateMacAddress(),
    clientId: generateClientUuid(),
    firmwareVersion: DEFAULT_FIRMWARE_VERSION,
    wsUrl: "",
    wsToken: "",
    protocolVersion: 1,
    maxTextLength: DEFAULT_MAX_TEXT_LENGTH,
    musicApiUrl: "",
    activated: false,
    updatedAt: Date.now(),
  };
}

function normalizeBot(id: BotId, raw: unknown): BotConfig {
  const base = createDefaultBot(id);
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Partial<BotConfig>;
  const str = (v: unknown, fallback: string) =>
    typeof v === "string" ? v.trim() : fallback;
  const pv: ProtocolVersion = r.protocolVersion === 2 || r.protocolVersion === 3 ? r.protocolVersion : 1;
  const maxTextLength =
    typeof r.maxTextLength === "number" &&
    Number.isInteger(r.maxTextLength) &&
    r.maxTextLength >= 1 &&
    r.maxTextLength <= 1000
      ? r.maxTextLength
      : base.maxTextLength;

  return {
    id,
    displayName: str(r.displayName, base.displayName) || base.displayName,
    enabled: typeof r.enabled === "boolean" ? r.enabled : base.enabled,
    greeting: str(r.greeting, base.greeting),
    otaUrl: str(r.otaUrl, base.otaUrl) || base.otaUrl,
    deviceId:
      typeof r.deviceId === "string" && isValidMac(r.deviceId)
        ? r.deviceId.trim().toLowerCase()
        : base.deviceId,
    clientId:
      typeof r.clientId === "string" && isValidUuid(r.clientId) ? r.clientId.trim() : base.clientId,
    boardName: str(r.boardName, base.boardName) || base.boardName,
    firmwareVersion: str(r.firmwareVersion, base.firmwareVersion) || base.firmwareVersion,
    language: str(r.language, base.language) || base.language,
    wsUrl: str(r.wsUrl, ""),
    wsToken: str(r.wsToken, ""),
    protocolVersion: pv,
    maxTextLength,
    musicApiUrl: str(r.musicApiUrl, ""),
    activated: Boolean(r.activated),
    updatedAt: typeof r.updatedAt === "number" ? r.updatedAt : base.updatedAt,
  };
}

function writeStore(bots: Record<BotId, BotConfig>): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${STORE_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(bots, null, 2), { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmp, STORE_FILE);
}

export function loadAllBots(): Record<BotId, BotConfig> {
  let parsed: Record<string, unknown> = {};
  let needsWrite = false;
  try {
    parsed = JSON.parse(fs.readFileSync(STORE_FILE, "utf8")) as Record<string, unknown>;
  } catch {
    needsWrite = true;
  }

  const result = {} as Record<BotId, BotConfig>;
  for (const id of BOT_IDS) {
    if (!parsed[id]) needsWrite = true;
    result[id] = normalizeBot(id, parsed[id]);
  }
  // Persist generated identities so they stay stable (equivalent to ESP32 NVS).
  if (needsWrite) writeStore(result);
  return result;
}

export function loadBot(id: BotId): BotConfig {
  return loadAllBots()[id];
}

export type BotUpdate = Partial<Omit<BotConfig, "id" | "updatedAt">>;

export function validateBotUpdate(update: BotUpdate): string | null {
  if (update.otaUrl !== undefined && update.otaUrl.trim() && !isValidHttpUrl(update.otaUrl)) {
    return "OTA URL phải bắt đầu bằng http:// hoặc https://";
  }
  if (update.deviceId !== undefined && !isValidMac(update.deviceId)) {
    return "Device-Id (MAC) phải có dạng xx:xx:xx:xx:xx:xx";
  }
  if (update.clientId !== undefined && !isValidUuid(update.clientId)) {
    return "Client-Id phải là UUID v4 hợp lệ";
  }
  if (update.wsUrl !== undefined && update.wsUrl.trim() && !isValidWsUrl(update.wsUrl)) {
    return "WebSocket URL phải bắt đầu bằng ws:// hoặc wss://";
  }
  if (
    update.musicApiUrl !== undefined &&
    update.musicApiUrl.trim() &&
    !isValidHttpUrl(update.musicApiUrl)
  ) {
    return "Music Server URL phải bắt đầu bằng http:// hoặc https://";
  }
  if (update.displayName !== undefined && update.displayName.length > 60) {
    return "Tên hiển thị tối đa 60 ký tự";
  }
  if (update.greeting !== undefined && update.greeting.length > 500) {
    return "Lời chào tối đa 500 ký tự";
  }
  if (
    update.maxTextLength !== undefined &&
    (!Number.isInteger(update.maxTextLength) ||
      update.maxTextLength < 1 ||
      update.maxTextLength > 1000)
  ) {
    return "Giới hạn ký tự nhập phải là số nguyên từ 1 đến 1000";
  }
  return null;
}

export function updateBot(id: BotId, update: BotUpdate): BotConfig {
  const all = loadAllBots();
  const current = all[id];
  const identityChanged =
    (update.deviceId !== undefined && update.deviceId.trim().toLowerCase() !== current.deviceId) ||
    (update.clientId !== undefined && update.clientId.trim() !== current.clientId) ||
    (update.otaUrl !== undefined && update.otaUrl.trim() !== current.otaUrl);

  const next = normalizeBot(id, {
    ...current,
    ...update,
    activated: update.activated ?? (identityChanged ? false : current.activated),
    updatedAt: Date.now(),
  });
  all[id] = next;
  writeStore(all);
  return next;
}

export function isBotAvailable(bot: BotConfig): boolean {
  return bot.enabled && isValidWsUrl(bot.wsUrl);
}

export function toPublicBot(bot: BotConfig): PublicBotInfo {
  return {
    id: bot.id,
    displayName: bot.displayName,
    language: bot.language,
    greeting: bot.greeting,
    maxTextLength: bot.maxTextLength,
    available: isBotAvailable(bot),
  };
}
