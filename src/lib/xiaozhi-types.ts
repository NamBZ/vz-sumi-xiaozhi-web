export type ProtocolVersion = 1 | 2 | 3;

export type ListeningMode = "manual" | "auto";

export type DeviceState =
  | "idle"
  | "connecting"
  | "listening"
  | "speaking"
  | "error";

export interface XiaozhiConfig {
  otaUrl: string;
  deviceId: string;
  clientId: string;
  boardName: string;
  firmwareVersion: string;
  language: string;
  wsUrl: string;
  wsToken: string;
  protocolVersion: ProtocolVersion;
  listeningMode: ListeningMode;
  activated: boolean;
}

export interface OtaActivationInfo {
  code?: string;
  message?: string;
  challenge?: string;
  timeout_ms?: number;
}

export interface OtaWebsocketInfo {
  url?: string;
  token?: string;
  version?: number;
}

export interface OtaMqttInfo {
  endpoint?: string;
  client_id?: string;
  username?: string;
  password?: string;
  publish_topic?: string;
  keepalive?: number;
}

export interface OtaCheckResult {
  ok: boolean;
  httpStatus: number;
  error?: string;
  activation?: OtaActivationInfo;
  websocket?: OtaWebsocketInfo;
  mqtt?: OtaMqttInfo;
  firmware?: {
    version?: string;
    url?: string;
    force?: number;
  };
  serverTime?: {
    timestamp?: number;
    timezone_offset?: number;
  };
  raw?: Record<string, unknown>;
}

export interface OtaActivateResult {
  status: "activated" | "pending" | "error";
  httpStatus: number;
  message?: string;
  deviceId?: number;
  raw?: unknown;
}

export interface LyricLine {
  timeSec: number;
  text: string;
}

export interface MusicTrack {
  id: string;
  title: string;
  artist: string;
  album?: string;
  coverUrl?: string;
  audioUrl: string;
  durationSec?: number;
  isPreview?: boolean;
  source: "custom" | "itunes";
  lyrics?: LyricLine[];
}

export type MusicControlAction = "pause" | "resume" | "stop";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  emotion?: string;
  source?: "text" | "voice" | "alert" | "music";
  track?: MusicTrack;
  timestamp: number;
  streaming?: boolean;
}

export interface ProtocolLogEntry {
  id: string;
  direction: "in" | "out" | "sys";
  summary: string;
  payload?: unknown;
  timestamp: number;
}

export interface BridgeConnectPayload {
  connectionId: string;
  connectionLabel: string;
  wsUrl: string;
  token: string;
  protocolVersion: ProtocolVersion;
  deviceId: string;
  clientId: string;
  boardName: string;
  firmwareVersion: string;
  maxTextLength: number;
  botId: BotId;
  musicApiUrl: string;
  language: string;
  volume?: number;
  muted?: boolean;
}

export type BotId = "vi" | "en";
export const BOT_IDS: readonly BotId[] = ["vi", "en"];

export function isBotId(value: unknown): value is BotId {
  return value === "vi" || value === "en";
}

/** A single upstream XiaoZhi device/WebSocket connection belonging to a language bot. */
export interface BotConnection {
  id: string;
  label: string;
  enabled: boolean;
  otaUrl: string;
  deviceId: string;
  clientId: string;
  boardName: string;
  firmwareVersion: string;
  wsUrl: string;
  wsToken: string;
  protocolVersion: ProtocolVersion;
  activated: boolean;
  updatedAt: number;
}

/** Server-side bot configuration (stored in data/bots.json, admin only). */
export interface BotConfig {
  id: BotId;
  displayName: string;
  enabled: boolean;
  greeting: string;
  language: string;
  maxTextLength: number;
  musicApiUrl: string;
  connections: BotConnection[];
  updatedAt: number;
}

/** Public bot info exposed to the chat page (never contains tokens or device identities). */
export interface PublicBotInfo {
  id: BotId;
  displayName: string;
  language: string;
  greeting: string;
  maxTextLength: number;
  available: boolean;
  availableConnections: number;
}

export type ClientToBridgeMessage =
  | {
      type: "bridge_connect";
      botId: BotId;
      connectionId?: string;
      volume?: number;
      muted?: boolean;
    }
  | { type: "bridge_disconnect" }
  | { type: "send_text"; text: string }
  | { type: "start_listening"; mode: ListeningMode }
  | { type: "stop_listening" }
  | { type: "abort"; reason?: "wake_word_detected" }
  | { type: "set_volume"; volume: number }
  | { type: "set_muted"; muted: boolean };

export type BridgeToClientMessage =
  | { type: "bridge_connecting" }
  | {
      type: "bridge_ready";
      sessionId: string;
      connectionId: string;
      serverSampleRate: number;
      serverFrameDuration: number;
    }
  | { type: "bridge_closed"; code?: number; reason?: string }
  | { type: "bridge_error"; message: string; detail?: string }
  | { type: "xiaozhi_json"; payload: Record<string, unknown> }
  | { type: "mcp_volume_changed"; volume: number }
  | { type: "mcp_music_play"; track: MusicTrack }
  | { type: "mcp_music_results"; query: string; tracks: MusicTrack[] }
  | { type: "mcp_music_control"; action: MusicControlAction }
  | {
      type: "protocol_log";
      direction: "in" | "out" | "sys";
      summary: string;
      payload?: unknown;
    };

export const DEFAULT_OTA_URL = "https://api.tenclass.net/xiaozhi/ota/";
export const DEFAULT_XIAOZHI_WS_URL = "wss://api.tenclass.net/xiaozhi/v1/";
export const DEFAULT_BOARD_NAME = "xiaozhi-web";
export const DEFAULT_FIRMWARE_VERSION = "2.6.0";
export const DEFAULT_LANGUAGE = "vi-VN";
export const DEFAULT_MAX_TEXT_LENGTH = 16;
export const UPLINK_SAMPLE_RATE = 16000;
export const OPUS_FRAME_DURATION_MS = 60;
export const UPLINK_FRAME_SAMPLES =
  (UPLINK_SAMPLE_RATE / 1000) * OPUS_FRAME_DURATION_MS; // 960 samples
