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
import { getConnectionActiveCount } from "./active-connections";
import { getDataDir, getDb, withTransaction } from "./db";
import { loadConnectionHealthMap, resetConnectionCircuit } from "./telegram-store";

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

function getLegacyStoreFile(): string {
  return path.join(getDataDir(), "bots.json");
}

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
): BotConnection {
  const base = createDefaultConnection(botId, indexNumber);
  if (!raw || typeof raw !== "object") {
    seenIds.add(base.id);
    return base;
  }

  const r = raw as Partial<BotConnection>;
  let connId = typeof r.id === "string" ? r.id.trim() : "";
  if (!connId || seenIds.has(connId)) {
    connId = base.id;
  }
  seenIds.add(connId);

  const pv: ProtocolVersion =
    r.protocolVersion === 2 || r.protocolVersion === 3 ? r.protocolVersion : 1;

  const hasValidMac = typeof r.deviceId === "string" && isValidMac(r.deviceId);
  const hasValidUuid = typeof r.clientId === "string" && isValidUuid(r.clientId);

  return {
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
}

type LegacyBotShape = Partial<BotConfig> &
  Partial<Omit<BotConnection, "id" | "label" | "enabled">>;

function normalizeLegacyBot(id: BotId, raw: unknown): BotConfig {
  const base = createDefaultBot(id);
  if (!raw || typeof raw !== "object") return base;

  const r = raw as LegacyBotShape;
  const maxTextLength =
    typeof r.maxTextLength === "number" &&
    Number.isInteger(r.maxTextLength) &&
    r.maxTextLength >= 1 &&
    r.maxTextLength <= 1000
      ? r.maxTextLength
      : base.maxTextLength;

  const seenIds = new Set<string>();
  const connections = Array.isArray(r.connections)
    ? r.connections.map((item, idx) => normalizeConnection(id, item, idx + 1, seenIds))
    : [
        normalizeConnection(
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
        ),
      ];

  return {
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
}

function insertBotWithConnections(db: ReturnType<typeof getDb>, bot: BotConfig): void {
  db.prepare(
    `INSERT INTO bots (id, display_name, enabled, greeting, language, max_text_length, music_api_url, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       display_name = excluded.display_name,
       enabled = excluded.enabled,
       greeting = excluded.greeting,
       language = excluded.language,
       max_text_length = excluded.max_text_length,
       music_api_url = excluded.music_api_url,
       updated_at = excluded.updated_at`
  ).run(
    bot.id,
    bot.displayName,
    bot.enabled ? 1 : 0,
    bot.greeting,
    bot.language,
    bot.maxTextLength,
    bot.musicApiUrl,
    bot.updatedAt
  );

  const stmt = db.prepare(
    `INSERT INTO bot_connections (
       id, bot_id, sort_order, label, enabled, ota_url, device_id, client_id,
       board_name, firmware_version, ws_url, ws_token, protocol_version, activated, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       bot_id = excluded.bot_id,
       sort_order = excluded.sort_order,
       label = excluded.label,
       enabled = excluded.enabled,
       ota_url = excluded.ota_url,
       device_id = excluded.device_id,
       client_id = excluded.client_id,
       board_name = excluded.board_name,
       firmware_version = excluded.firmware_version,
       ws_url = excluded.ws_url,
       ws_token = excluded.ws_token,
       protocol_version = excluded.protocol_version,
       activated = excluded.activated,
       updated_at = excluded.updated_at`
  );

  bot.connections.forEach((conn, idx) => {
    stmt.run(
      conn.id,
      bot.id,
      idx,
      conn.label,
      conn.enabled ? 1 : 0,
      conn.otaUrl,
      conn.deviceId,
      conn.clientId,
      conn.boardName,
      conn.firmwareVersion,
      conn.wsUrl,
      conn.wsToken,
      conn.protocolVersion,
      conn.activated ? 1 : 0,
      conn.updatedAt
    );
  });
}

function ensureBotsSeeded(): void {
  const db = getDb();
  const rows = db.prepare("SELECT id FROM bots").all() as Array<{ id: string }>;
  const existing = new Set(rows.map((r) => r.id));
  if (BOT_IDS.every((id) => existing.has(id))) {
    return;
  }

  let legacyParsed: Record<string, unknown> = {};
  try {
    legacyParsed = JSON.parse(fs.readFileSync(getLegacyStoreFile(), "utf8")) as Record<
      string,
      unknown
    >;
  } catch {
    // No legacy bots.json file
  }

  withTransaction((tx) => {
    for (const id of BOT_IDS) {
      if (existing.has(id)) continue;
      const bot = legacyParsed[id] ? normalizeLegacyBot(id, legacyParsed[id]) : createDefaultBot(id);
      insertBotWithConnections(tx, bot);
    }
  });
}

function rowToConnection(row: Record<string, unknown>): BotConnection {
  const pv = Number(row.protocol_version);
  return {
    id: String(row.id),
    label: String(row.label),
    enabled: Number(row.enabled) === 1,
    otaUrl: String(row.ota_url),
    deviceId: String(row.device_id),
    clientId: String(row.client_id),
    boardName: String(row.board_name),
    firmwareVersion: String(row.firmware_version),
    wsUrl: String(row.ws_url),
    wsToken: String(row.ws_token),
    protocolVersion: pv === 2 || pv === 3 ? pv : 1,
    activated: Number(row.activated) === 1,
    updatedAt: Number(row.updated_at),
  };
}

export function loadAllBots(): Record<BotId, BotConfig> {
  ensureBotsSeeded();
  const db = getDb();
  const botRows = db.prepare("SELECT * FROM bots").all() as Array<Record<string, unknown>>;
  const connRows = db
    .prepare("SELECT * FROM bot_connections ORDER BY sort_order ASC, rowid ASC")
    .all() as Array<Record<string, unknown>>;

  const connsByBot: Record<BotId, BotConnection[]> = { vi: [], en: [] };
  for (const row of connRows) {
    const botId: BotId = row.bot_id === "en" ? "en" : "vi";
    connsByBot[botId].push(rowToConnection(row));
  }

  const byId = new Map<string, Record<string, unknown>>();
  for (const row of botRows) {
    byId.set(String(row.id), row);
  }

  const result = {} as Record<BotId, BotConfig>;
  for (const id of BOT_IDS) {
    const row = byId.get(id);
    if (!row) {
      result[id] = createDefaultBot(id);
      continue;
    }
    result[id] = {
      id,
      displayName: String(row.display_name),
      enabled: Number(row.enabled) === 1,
      greeting: String(row.greeting),
      language: String(row.language),
      maxTextLength: Number(row.max_text_length || DEFAULT_MAX_TEXT_LENGTH),
      musicApiUrl: String(row.music_api_url || ""),
      connections: connsByBot[id],
      updatedAt: Number(row.updated_at),
    };
  }

  return result;
}

export function loadBot(id: BotId): BotConfig {
  return loadAllBots()[id];
}

export type BotUpdate = Partial<
  Pick<
    BotConfig,
    "displayName" | "enabled" | "greeting" | "language" | "maxTextLength" | "musicApiUrl"
  >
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
  const current = loadBot(id);
  const now = Date.now();
  const next: BotConfig = {
    ...current,
    displayName:
      update.displayName !== undefined
        ? update.displayName.trim() || current.displayName
        : current.displayName,
    enabled: typeof update.enabled === "boolean" ? update.enabled : current.enabled,
    greeting: update.greeting !== undefined ? update.greeting.trim() : current.greeting,
    language:
      update.language !== undefined
        ? update.language.trim() || current.language
        : current.language,
    maxTextLength:
      typeof update.maxTextLength === "number" &&
      Number.isInteger(update.maxTextLength) &&
      update.maxTextLength >= 1 &&
      update.maxTextLength <= 1000
        ? update.maxTextLength
        : current.maxTextLength,
    musicApiUrl:
      update.musicApiUrl !== undefined ? update.musicApiUrl.trim() : current.musicApiUrl,
    updatedAt: now,
  };

  const db = getDb();
  db.prepare(
    `UPDATE bots
     SET display_name = ?, enabled = ?, greeting = ?, language = ?,
         max_text_length = ?, music_api_url = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    next.displayName,
    next.enabled ? 1 : 0,
    next.greeting,
    next.language,
    next.maxTextLength,
    next.musicApiUrl,
    now,
    id
  );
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
  const now = Date.now();
  const merged = normalizeConnection(
    botId,
    {
      ...base,
      label: nextConnectionLabel(botId, current.connections),
      ...input,
      id: base.id,
      activated: Boolean(input?.activated),
      updatedAt: now,
    },
    current.connections.length + 1,
    seenIds
  );

  withTransaction((db) => {
    const maxOrderRow = db
      .prepare("SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM bot_connections WHERE bot_id = ?")
      .get(botId) as { max_order: number };
    const nextOrder = Number(maxOrderRow?.max_order ?? -1) + 1;

    db.prepare(
      `INSERT INTO bot_connections (
         id, bot_id, sort_order, label, enabled, ota_url, device_id, client_id,
         board_name, firmware_version, ws_url, ws_token, protocol_version, activated, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      merged.id,
      botId,
      nextOrder,
      merged.label,
      merged.enabled ? 1 : 0,
      merged.otaUrl,
      merged.deviceId,
      merged.clientId,
      merged.boardName,
      merged.firmwareVersion,
      merged.wsUrl,
      merged.wsToken,
      merged.protocolVersion,
      merged.activated ? 1 : 0,
      now
    );
    db.prepare("UPDATE bots SET updated_at = ? WHERE id = ?").run(now, botId);
  });

  return { bot: loadBot(botId), connection: merged };
}

export function updateBotConnection(
  botId: BotId,
  connectionId: string,
  update: BotConnectionUpdate
): { bot: BotConfig; connection: BotConnection } | null {
  const current = loadBot(botId);
  const index = current.connections.findIndex((c) => c.id === connectionId);
  if (index === -1) return null;

  const existing = current.connections[index];
  const identityChanged =
    (update.deviceId !== undefined &&
      update.deviceId.trim().toLowerCase() !== existing.deviceId) ||
    (update.clientId !== undefined && update.clientId.trim() !== existing.clientId) ||
    (update.otaUrl !== undefined && update.otaUrl.trim() !== existing.otaUrl);

  const now = Date.now();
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
      updatedAt: now,
    },
    index + 1,
    seenIds
  );

  withTransaction((db) => {
    db.prepare(
      `UPDATE bot_connections
       SET label = ?, enabled = ?, ota_url = ?, device_id = ?, client_id = ?,
           board_name = ?, firmware_version = ?, ws_url = ?, ws_token = ?,
           protocol_version = ?, activated = ?, updated_at = ?
       WHERE id = ? AND bot_id = ?`
    ).run(
      nextConn.label,
      nextConn.enabled ? 1 : 0,
      nextConn.otaUrl,
      nextConn.deviceId,
      nextConn.clientId,
      nextConn.boardName,
      nextConn.firmwareVersion,
      nextConn.wsUrl,
      nextConn.wsToken,
      nextConn.protocolVersion,
      nextConn.activated ? 1 : 0,
      now,
      connectionId,
      botId
    );
    db.prepare("UPDATE bots SET updated_at = ? WHERE id = ?").run(now, botId);
  });

  // If admin updated connection endpoint/credentials or re-enabled/activated it, clear tripped circuit
  if (
    update.wsUrl !== undefined ||
    update.wsToken !== undefined ||
    update.deviceId !== undefined ||
    update.clientId !== undefined ||
    update.activated === true ||
    update.enabled === true
  ) {
    resetConnectionCircuit(connectionId);
  }

  return { bot: loadBot(botId), connection: nextConn };
}

export function deleteBotConnection(
  botId: BotId,
  connectionId: string
): { bot: BotConfig } | null {
  ensureBotsSeeded();
  const db = getDb();
  const res = db
    .prepare("DELETE FROM bot_connections WHERE id = ? AND bot_id = ?")
    .run(connectionId, botId);
  if (Number(res.changes) === 0) return null;

  db.prepare("UPDATE bots SET updated_at = ? WHERE id = ?").run(Date.now(), botId);
  return { bot: loadBot(botId) };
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

/**
 * Smart random connection selection:
 * 1. Excludes circuit-broken & unhealthy connections when healthy alternatives exist.
 * 2. Prefers idle / least-busy connections (fewest active WebSocket sessions) so
 *    concurrent users don't collide on the same xiaozhi.me MAC address.
 * 3. Uniformly randomizes among the best-tier least-busy candidates.
 */
export function pickSmartAvailableConnection(
  bot: BotConfig,
  excludeIds?: ReadonlySet<string>
): BotConnection | null {
  const available = getAvailableConnections(bot).filter(
    (c) => !excludeIds || !excludeIds.has(c.id)
  );
  if (available.length === 0) return null;
  if (available.length === 1) return available[0];

  const healthMap = loadConnectionHealthMap(bot.id);

  // Tier 1: Circuit closed AND not currently failing health checks
  const healthyTier = available.filter((c) => {
    const h = healthMap[c.id];
    if (!h) return true;
    return !h.circuitOpen && h.ok;
  });

  // Tier 2: Circuit closed (even if last single check failed)
  const nonTrippedTier =
    healthyTier.length > 0
      ? healthyTier
      : available.filter((c) => !healthMap[c.id]?.circuitOpen);

  // Tier 3: Last-resort fallback if every connection is tripped
  const tier = nonTrippedTier.length > 0 ? nonTrippedTier : available;

  // Prefer the least-busy (ideally 0 active sessions) connections inside the selected tier
  let minActive = Infinity;
  for (const c of tier) {
    const active = getConnectionActiveCount(c.id);
    if (active < minActive) minActive = active;
  }
  const leastBusy = tier.filter((c) => getConnectionActiveCount(c.id) === minActive);

  if (leastBusy.length === 1) return leastBusy[0];
  return leastBusy[crypto.randomInt(0, leastBusy.length)];
}

/** Alias kept for callers selecting a connection for a new chat page visit. */
export function pickRandomAvailableConnection(
  bot: BotConfig,
  excludeIds?: ReadonlySet<string>
): BotConnection | null {
  return pickSmartAvailableConnection(bot, excludeIds);
}

/**
 * Resolves a connection for a chat session: keeps the pinned connection when it is
 * still available and not circuit-broken; otherwise picks a smart random healthy/idle one.
 */
export function resolveBotConnection(
  bot: BotConfig,
  preferredConnectionId?: string,
  excludeIds?: ReadonlySet<string>
): BotConnection | null {
  if (!bot.enabled) return null;
  const trimmed =
    typeof preferredConnectionId === "string" ? preferredConnectionId.trim() : "";
  if (trimmed && (!excludeIds || !excludeIds.has(trimmed))) {
    const pinned = bot.connections.find(
      (c) => c.id === trimmed && isConnectionAvailable(c)
    );
    if (pinned) {
      const health = loadConnectionHealthMap(bot.id)[pinned.id];
      if (!health?.circuitOpen) {
        return pinned;
      }
    }
  }
  return pickSmartAvailableConnection(bot, excludeIds);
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
