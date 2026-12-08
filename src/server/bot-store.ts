import crypto from "node:crypto";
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
  type BotConnection,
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
function getDataDir(): string {
  return process.env.XIAOZHI_DATA_DIR || path.join(process.cwd(), "data");
}

function getStoreFile(): string {
  return path.join(getDataDir(), "bots.json");
}

interface BotLanguageDefaults {
  displayName: string;
  language: string;
  greeting: string;
  boardName: string;
  connectionLabelPrefix: string;
}

const BOT_DEFAULTS: Record<BotId, BotLanguageDefaults> = {
  vi: {
    displayName: "Sumi",
    language: "vi-VN",
    greeting: "Xin chào! Mình là Sumi. Bạn muốn nói chuyện gì hôm nay?",
    boardName: `${DEFAULT_BOARD_NAME}-vi`,
    connectionLabelPrefix: "Kết nối",
  },
  en: {
    displayName: "Sumi",
    language: "en-US",
    greeting: "Hi there! I'm Sumi. What would you like to talk about?",
    boardName: `${DEFAULT_BOARD_NAME}-en`,
    connectionLabelPrefix: "Connection",
  },
};

function defaultConnectionLabel(botId: BotId, indexNumber: number): string {
  return `${BOT_DEFAULTS[botId].connectionLabelPrefix} #${indexNumber}`;
}

function nextConnectionLabel(botId: BotId, existing: BotConnection[]): string {
  const prefix = BOT_DEFAULTS[botId].connectionLabelPrefix;
  const used = new Set(existing.map((c) => c.label.trim().toLowerCase()));
  let n = existing.length + 1;
  while (used.has(`${prefix} #${n}`.toLowerCase())) {
    n += 1;
  }
  return `${prefix} #${n}`;
}

function generateUniqueMac(existingMacs: Set<string>): string {
  for (let i = 0; i < 16; i += 1) {
    const mac = generateMacAddress();
    if (!existingMacs.has(mac)) {
      return mac;
    }
  }
  return generateMacAddress();
}

function createDefaultConnection(
  botId: BotId,
  indexNumber = 1,
  existingMacs?: Set<string>
): BotConnection {
  const defaults = BOT_DEFAULTS[botId];
  return {
    id: generateClientUuid(),
    label: defaultConnectionLabel(botId, indexNumber),
    enabled: true,
    otaUrl: DEFAULT_OTA_URL,
    deviceId: existingMacs ? generateUniqueMac(existingMacs) : generateMacAddress(),
    clientId: generateClientUuid(),
    boardName: defaults.boardName,
    firmwareVersion: DEFAULT_FIRMWARE_VERSION,
    wsUrl: "",
    wsToken: "",
    protocolVersion: 1,
    activated: false,
    updatedAt: Date.now(),
  };
}

function createDefaultBot(id: BotId): BotConfig {
  const defaults = BOT_DEFAULTS[id];
  return {
    id,
    displayName: defaults.displayName,
    enabled: true,
    greeting: defaults.greeting,
    language: defaults.language,
    maxTextLength: DEFAULT_MAX_TEXT_LENGTH,
    musicApiUrl: "",
    connections: [createDefaultConnection(id, 1)],
    updatedAt: Date.now(),
  };
}

function trimStr(v: unknown, fallback: string): string {
  return typeof v === "string" ? v.trim() : fallback;
}

function normalizeConnection(
  botId: BotId,
  raw: unknown,
  indexNumber: number,
  seenIds: Set<string>
): { conn: BotConnection; mutated: boolean } {
  const base = createDefaultConnection(botId, indexNumber);
  if (!raw || typeof raw !== "object") {
    seenIds.add(base.id);
    return { conn: base, mutated: true };
  }

  const r = raw as Partial<BotConnection>;
  let mutated = false;

  let connId = typeof r.id === "string" ? r.id.trim() : "";
  if (!connId || seenIds.has(connId)) {
    connId = base.id;
    mutated = true;
  }
  seenIds.add(connId);

  const pv: ProtocolVersion =
    r.protocolVersion === 2 || r.protocolVersion === 3 ? r.protocolVersion : 1;

  const hasValidMac = typeof r.deviceId === "string" && isValidMac(r.deviceId);
  const hasValidUuid = typeof r.clientId === "string" && isValidUuid(r.clientId);
  if (!hasValidMac || !hasValidUuid) {
    mutated = true;
  }

  const conn: BotConnection = {
    id: connId,
    label: trimStr(r.label, base.label) || base.label,
    enabled: typeof r.enabled === "boolean" ? r.enabled : base.enabled,
    otaUrl: trimStr(r.otaUrl, base.otaUrl) || base.otaUrl,
    deviceId: hasValidMac ? (r.deviceId as string).trim().toLowerCase() : base.deviceId,
    clientId: hasValidUuid ? (r.clientId as string).trim() : base.clientId,
    boardName: trimStr(r.boardName, base.boardName) || base.boardName,
    firmwareVersion: trimStr(r.firmwareVersion, base.firmwareVersion) || base.firmwareVersion,
    wsUrl: trimStr(r.wsUrl, ""),
    wsToken: trimStr(r.wsToken, ""),
    protocolVersion: pv,
    activated: Boolean(r.activated),
    updatedAt: typeof r.updatedAt === "number" ? r.updatedAt : base.updatedAt,
  };

  return { conn, mutated };
}

type LegacyBotShape = Partial<BotConfig> & Partial<Omit<BotConnection, "id" | "label" | "enabled">>;

function normalizeBot(id: BotId, raw: unknown): { bot: BotConfig; mutated: boolean } {
  const base = createDefaultBot(id);
  if (!raw || typeof raw !== "object") {
    return { bot: base, mutated: true };
  }

  const r = raw as LegacyBotShape;
  let mutated = false;

  const maxTextLength =
    typeof r.maxTextLength === "number" &&
    Number.isInteger(r.maxTextLength) &&
    r.maxTextLength >= 1 &&
    r.maxTextLength <= 1000
      ? r.maxTextLength
      : base.maxTextLength;

  const seenIds = new Set<string>();
  let connections: BotConnection[];

  if (Array.isArray(r.connections)) {
    connections = r.connections.map((item, idx) => {
      const normalized = normalizeConnection(id, item, idx + 1, seenIds);
      if (normalized.mutated) mutated = true;
      return normalized.conn;
    });
  } else {
    // Auto-migrate legacy single-connection bots.json format without losing activated devices.
    mutated = true;
    const migrated = normalizeConnection(
      id,
      {
        label: defaultConnectionLabel(id, 1),
        enabled: true,
        otaUrl: r.otaUrl,
        deviceId: r.deviceId,
        clientId: r.clientId,
        boardName: r.boardName,
        firmwareVersion: r.firmwareVersion,
        wsUrl: r.wsUrl,
        wsToken: r.wsToken,
        protocolVersion: r.protocolVersion,
        activated: r.activated,
        updatedAt: r.updatedAt,
      },
      1,
      seenIds
    );
    connections = [migrated.conn];
  }

  const bot: BotConfig = {
    id,
    displayName: trimStr(r.displayName, base.displayName) || base.displayName,
    enabled: typeof r.enabled === "boolean" ? r.enabled : base.enabled,
    greeting: trimStr(r.greeting, base.greeting),
    language: trimStr(r.language, base.language) || base.language,
    maxTextLength,
    musicApiUrl: trimStr(r.musicApiUrl, ""),
    connections,
    updatedAt: typeof r.updatedAt === "number" ? r.updatedAt : base.updatedAt,
  };

  return { bot, mutated };
}

function writeStore(bots: Record<BotId, BotConfig>): void {
  const dataDir = getDataDir();
  const storeFile = getStoreFile();
  fs.mkdirSync(dataDir, { recursive: true });
  const suffix = `${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString("hex")}`;
  const tmp = `${storeFile}.${suffix}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(bots, null, 2), { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmp, storeFile);
}

export function loadAllBots(): Record<BotId, BotConfig> {
  const storeFile = getStoreFile();
  let parsed: Record<string, unknown> = {};
  let needsWrite = false;
  try {
    parsed = JSON.parse(fs.readFileSync(storeFile, "utf8")) as Record<string, unknown>;
  } catch {
    needsWrite = true;
  }

  const result = {} as Record<BotId, BotConfig>;
  for (const id of BOT_IDS) {
    if (!parsed[id]) needsWrite = true;
    const normalized = normalizeBot(id, parsed[id]);
    if (normalized.mutated) needsWrite = true;
    result[id] = normalized.bot;
  }
  // Persist generated identities and migrated schemas so IDs stay stable (equivalent to ESP32 NVS).
  if (needsWrite) writeStore(result);
  return result;
}

export function loadBot(id: BotId): BotConfig {
  return loadAllBots()[id];
}

export type BotUpdate = Partial<
  Pick<BotConfig, "displayName" | "enabled" | "greeting" | "language" | "maxTextLength" | "musicApiUrl">
>;

export type BotConnectionUpdate = Partial<Omit<BotConnection, "id" | "updatedAt">>;

export function validateBotUpdate(update: BotUpdate): string | null {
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
  if (update.language !== undefined && update.language.length > 32) {
    return "Mã ngôn ngữ tối đa 32 ký tự";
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

export function validateConnectionUpdate(update: BotConnectionUpdate): string | null {
  if (update.label !== undefined && update.label.length > 60) {
    return "Tên kết nối tối đa 60 ký tự";
  }
  if (update.otaUrl !== undefined && update.otaUrl.trim() && !isValidHttpUrl(update.otaUrl)) {
    return "OTA URL phải bắt đầu bằng http:// hoặc https://";
  }
  if (update.deviceId !== undefined && !isValidMac(update.deviceId)) {
    return "Device-Id (MAC) phải có dạng xx:xx:xx:xx:xx:xx";
  }
  if (update.clientId !== undefined && !isValidUuid(update.clientId)) {
    return "Client-Id phải là UUID v4 hợp lệ";
  }
  if (update.boardName !== undefined && update.boardName.length > 60) {
    return "Board Name tối đa 60 ký tự";
  }
  if (update.firmwareVersion !== undefined && update.firmwareVersion.length > 32) {
    return "Firmware Version tối đa 32 ký tự";
  }
  if (update.wsUrl !== undefined && update.wsUrl.trim() && !isValidWsUrl(update.wsUrl)) {
    return "WebSocket URL phải bắt đầu bằng ws:// hoặc wss://";
  }
  return null;
}

export function updateBot(id: BotId, update: BotUpdate): BotConfig {
  const all = loadAllBots();
  const current = all[id];
  const next = normalizeBot(id, {
    ...current,
    ...update,
    connections: current.connections,
    updatedAt: Date.now(),
  }).bot;
  all[id] = next;
  writeStore(all);
  return next;
}

export function getBotConnection(botId: BotId, connectionId: string): {
  bot: BotConfig;
  connection: BotConnection | null;
} {
  const bot = loadBot(botId);
  const connection = bot.connections.find((c) => c.id === connectionId) ?? null;
  return { bot, connection };
}

export function addBotConnection(
  botId: BotId,
  input?: BotConnectionUpdate
): { bot: BotConfig; connection: BotConnection } {
  const all = loadAllBots();
  const current = all[botId];
  const existingMacs = new Set<string>();
  for (const id of BOT_IDS) {
    for (const c of all[id].connections) {
      existingMacs.add(c.deviceId.toLowerCase());
    }
  }

  const base = createDefaultConnection(botId, current.connections.length + 1, existingMacs);
  const seenIds = new Set(current.connections.map((c) => c.id));
  const merged = normalizeConnection(
    botId,
    {
      ...base,
      label: nextConnectionLabel(botId, current.connections),
      ...input,
      id: base.id,
      activated: Boolean(input?.activated),
      updatedAt: Date.now(),
    },
    current.connections.length + 1,
    seenIds
  ).conn;

  const nextBot: BotConfig = {
    ...current,
    connections: [...current.connections, merged],
    updatedAt: Date.now(),
  };
  all[botId] = nextBot;
  writeStore(all);
  return { bot: nextBot, connection: merged };
}

export function updateBotConnection(
  botId: BotId,
  connectionId: string,
  update: BotConnectionUpdate
): { bot: BotConfig; connection: BotConnection } | null {
  const all = loadAllBots();
  const current = all[botId];
  const index = current.connections.findIndex((c) => c.id === connectionId);
  if (index === -1) return null;

  const existing = current.connections[index];
  const identityChanged =
    (update.deviceId !== undefined &&
      update.deviceId.trim().toLowerCase() !== existing.deviceId) ||
    (update.clientId !== undefined && update.clientId.trim() !== existing.clientId) ||
    (update.otaUrl !== undefined && update.otaUrl.trim() !== existing.otaUrl);

  const seenIds = new Set(
    current.connections.filter((c) => c.id !== connectionId).map((c) => c.id)
  );
  const nextConn = normalizeConnection(
    botId,
    {
      ...existing,
      ...update,
      id: existing.id,
      activated: update.activated ?? (identityChanged ? false : existing.activated),
      updatedAt: Date.now(),
    },
    index + 1,
    seenIds
  ).conn;

  const nextConnections = [...current.connections];
  nextConnections[index] = nextConn;

  const nextBot: BotConfig = {
    ...current,
    connections: nextConnections,
    updatedAt: Date.now(),
  };
  all[botId] = nextBot;
  writeStore(all);
  return { bot: nextBot, connection: nextConn };
}

export function deleteBotConnection(
  botId: BotId,
  connectionId: string
): { bot: BotConfig } | null {
  const all = loadAllBots();
  const current = all[botId];
  const nextConnections = current.connections.filter((c) => c.id !== connectionId);
  if (nextConnections.length === current.connections.length) {
    return null;
  }

  const nextBot: BotConfig = {
    ...current,
    connections: nextConnections,
    updatedAt: Date.now(),
  };
  all[botId] = nextBot;
  writeStore(all);
  return { bot: nextBot };
}

export function isConnectionAvailable(conn: BotConnection): boolean {
  return conn.enabled && isValidWsUrl(conn.wsUrl);
}

export function getAvailableConnections(bot: BotConfig): BotConnection[] {
  if (!bot.enabled) return [];
  return bot.connections.filter(isConnectionAvailable);
}

export function isBotAvailable(bot: BotConfig): boolean {
  return getAvailableConnections(bot).length > 0;
}

export function pickRandomAvailableConnection(bot: BotConfig): BotConnection | null {
  const available = getAvailableConnections(bot);
  if (available.length === 0) return null;
  if (available.length === 1) return available[0];
  return available[crypto.randomInt(0, available.length)];
}

/**
 * Resolves a connection for a chat session: keeps the pinned connection when it is
 * still available, otherwise picks a random available connection for the language.
 */
export function resolveBotConnection(
  bot: BotConfig,
  preferredConnectionId?: string
): BotConnection | null {
  if (!bot.enabled) return null;
  const trimmed =
    typeof preferredConnectionId === "string" ? preferredConnectionId.trim() : "";
  if (trimmed) {
    const pinned = bot.connections.find(
      (c) => c.id === trimmed && isConnectionAvailable(c)
    );
    if (pinned) return pinned;
  }
  return pickRandomAvailableConnection(bot);
}

export function toPublicBot(bot: BotConfig): PublicBotInfo {
  const availableConnections = getAvailableConnections(bot).length;
  return {
    id: bot.id,
    displayName: bot.displayName,
    language: bot.language,
    greeting: bot.greeting,
    maxTextLength: bot.maxTextLength,
    available: availableConnections > 0,
    availableConnections,
  };
}
