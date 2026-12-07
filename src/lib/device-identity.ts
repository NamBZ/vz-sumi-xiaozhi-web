import {
  DEFAULT_BOARD_NAME,
  DEFAULT_FIRMWARE_VERSION,
  DEFAULT_LANGUAGE,
  DEFAULT_OTA_URL,
  type ProtocolVersion,
  type XiaozhiConfig,
} from "./xiaozhi-types";

const STORAGE_KEY = "xiaozhi_web_config_v1";
const MAC_REGEX = /^([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$/;
const UUID_REGEX =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

function getRandomBytes(count: number): Uint8Array {
  const bytes = new Uint8Array(count);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < count; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return bytes;
}

/**
 * Generates a locally-administered unicast MAC address (xx:xx:xx:xx:xx:xx),
 * matching the format expected by XiaoZhi OTA & WebSocket Device-Id headers.
 */
export function generateMacAddress(): string {
  const bytes = getRandomBytes(6);
  // Set locally administered bit (0x02), clear multicast bit (0x01)
  bytes[0] = (bytes[0] & 0xfe) | 0x02;
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join(":");
}

export function generateClientUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = getRandomBytes(16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes).map((b) => b.toString(16).padStart(2, "0"));
  return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex
    .slice(6, 8)
    .join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10, 16).join("")}`;
}

export function isValidMac(mac: string): boolean {
  return MAC_REGEX.test(mac.trim());
}

export function isValidUuid(uuid: string): boolean {
  return UUID_REGEX.test(uuid.trim());
}

export function isValidHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function isValidWsUrl(url: string): boolean {
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === "ws:" || parsed.protocol === "wss:";
  } catch {
    return false;
  }
}

export function createDefaultConfig(): XiaozhiConfig {
  return {
    otaUrl: DEFAULT_OTA_URL,
    deviceId: generateMacAddress(),
    clientId: generateClientUuid(),
    boardName: DEFAULT_BOARD_NAME,
    firmwareVersion: DEFAULT_FIRMWARE_VERSION,
    language: DEFAULT_LANGUAGE,
    wsUrl: "",
    wsToken: "",
    protocolVersion: 1,
    listeningMode: "manual",
    activated: false,
  };
}

function normalizeProtocolVersion(val: unknown): ProtocolVersion {
  if (val === 2 || val === 3) return val;
  return 1;
}

export function loadStoredConfig(): XiaozhiConfig {
  if (typeof window === "undefined") {
    return createDefaultConfig();
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const fresh = createDefaultConfig();
      saveStoredConfig(fresh);
      return fresh;
    }
    const parsed = JSON.parse(raw) as Partial<XiaozhiConfig>;
    const defaults = createDefaultConfig();
    const merged: XiaozhiConfig = {
      otaUrl:
        typeof parsed.otaUrl === "string" && parsed.otaUrl.trim()
          ? parsed.otaUrl.trim()
          : defaults.otaUrl,
      deviceId:
        typeof parsed.deviceId === "string" && isValidMac(parsed.deviceId)
          ? parsed.deviceId.trim().toLowerCase()
          : defaults.deviceId,
      clientId:
        typeof parsed.clientId === "string" && isValidUuid(parsed.clientId)
          ? parsed.clientId.trim()
          : defaults.clientId,
      boardName:
        typeof parsed.boardName === "string" && parsed.boardName.trim()
          ? parsed.boardName.trim()
          : defaults.boardName,
      firmwareVersion:
        typeof parsed.firmwareVersion === "string" && parsed.firmwareVersion.trim()
          ? parsed.firmwareVersion.trim()
          : defaults.firmwareVersion,
      language:
        typeof parsed.language === "string" && parsed.language.trim()
          ? parsed.language.trim()
          : defaults.language,
      wsUrl: typeof parsed.wsUrl === "string" ? parsed.wsUrl.trim() : "",
      wsToken: typeof parsed.wsToken === "string" ? parsed.wsToken.trim() : "",
      protocolVersion: normalizeProtocolVersion(parsed.protocolVersion),
      listeningMode: parsed.listeningMode === "auto" ? "auto" : "manual",
      activated: Boolean(parsed.activated),
    };
    return merged;
  } catch {
    return createDefaultConfig();
  }
}

export function saveStoredConfig(config: XiaozhiConfig): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}
