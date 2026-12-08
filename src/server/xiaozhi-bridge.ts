import OpusScript from "opusscript";
import WebSocket, { type RawData } from "ws";
import { handleMcpRequest } from "../lib/mcp-handler";
import {
  decodeBinaryAudioFrame,
  encodeBinaryAudioFrame,
} from "../lib/ws-binary-framing";
import { markConnectionActive, unmarkConnectionActive } from "./active-connections";
import { loadBot, resolveBotConnection } from "./bot-store";
import { searchMusic } from "./music-service";
import {
  DEFAULT_MAX_TEXT_LENGTH,
  OPUS_FRAME_DURATION_MS,
  UPLINK_FRAME_SAMPLES,
  UPLINK_SAMPLE_RATE,
  isBotId,
  type BridgeConnectPayload,
  type BridgeToClientMessage,
  type ClientToBridgeMessage,
  type MusicTrack,
  type ProtocolVersion,
} from "../lib/xiaozhi-types";

type OpusSampleRate = 8000 | 12000 | 16000 | 24000 | 48000;

const UPLINK_FRAME_BYTES = UPLINK_FRAME_SAMPLES * 2; // 16-bit PCM mono = 1920 bytes
const HELLO_TIMEOUT_MS = 10_000;
// Protocol frames may contain server details; only forward them to clients when debugging.
const DEBUG_PROTOCOL = process.env.XIAOZHI_DEBUG === "1";

function toValidOpusSampleRate(rate: unknown): OpusSampleRate {
  if (
    rate === 8000 ||
    rate === 12000 ||
    rate === 16000 ||
    rate === 24000 ||
    rate === 48000
  ) {
    return rate;
  }
  return 24000;
}

function rawDataToBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (Array.isArray(data)) return Buffer.concat(data);
  return Buffer.from(data);
}

export class XiaozhiBridgeSession {
  private readonly clientWs: WebSocket;
  private upstreamWs: WebSocket | null = null;
  private helloTimer: NodeJS.Timeout | null = null;

  private config: BridgeConnectPayload | null = null;
  private protocolVersion: ProtocolVersion = 1;
  private maxTextLength = DEFAULT_MAX_TEXT_LENGTH;
  private sessionId = "";
  private serverSampleRate: OpusSampleRate = 24000;
  private serverFrameDuration = OPUS_FRAME_DURATION_MS;
  private ready = false;
  private volume = 80;
  private muted = false;
  private currentTrack: MusicTrack | null = null;
  private listenStartMs = 0;
  private activeConnId: string | null = null;

  private opusEncoder: OpusScript | null = null;
  private opusDecoder: OpusScript | null = null;
  private pcmUplinkBuffer: Buffer = Buffer.alloc(0);

  constructor(clientWs: WebSocket) {
    this.clientWs = clientWs;
    this.clientWs.on("message", (data, isBinary) => {
      if (isBinary) {
        this.handleClientBinary(rawDataToBuffer(data));
      } else {
        this.handleClientText(rawDataToBuffer(data).toString("utf8"));
      }
    });
    this.clientWs.on("close", () => {
      this.cleanup();
    });
    this.clientWs.on("error", () => {
      this.cleanup();
    });
  }

  private sendToClient(msg: BridgeToClientMessage): void {
    if (this.clientWs.readyState === WebSocket.OPEN) {
      this.clientWs.send(JSON.stringify(msg));
    }
  }

  private logProtocol(
    direction: "in" | "out" | "sys",
    summary: string,
    payload?: unknown
  ): void {
    if (!DEBUG_PROTOCOL) return;
    this.sendToClient({
      type: "protocol_log",
      direction,
      summary,
      payload,
    });
  }

  private sendUpstreamJson(obj: Record<string, unknown>, logSummary?: string): boolean {
    if (!this.upstreamWs || this.upstreamWs.readyState !== WebSocket.OPEN) {
      return false;
    }
    const serialized = JSON.stringify(obj);
    this.upstreamWs.send(serialized);
    this.logProtocol("out", logSummary || `JSON ${String(obj.type || "unknown")}`, obj);
    return true;
  }

  private handleClientText(raw: string): void {
    let msg: ClientToBridgeMessage;
    try {
      msg = JSON.parse(raw) as ClientToBridgeMessage;
    } catch {
      this.sendToClient({
        type: "bridge_error",
        message: "Tin nhắn điều khiển gửi tới bridge không hợp lệ.",
      });
      return;
    }

    switch (msg.type) {
      case "bridge_connect": {
        if (!isBotId(msg.botId)) {
          this.sendToClient({ type: "bridge_error", message: "Unknown bot." });
          return;
        }
        const bot = loadBot(msg.botId);
        const conn = resolveBotConnection(bot, msg.connectionId);
        if (!conn) {
          this.sendToClient({
            type: "bridge_error",
            message: "Bot is not configured yet. Please contact the administrator.",
          });
          return;
        }
        this.connectUpstream({
          connectionId: conn.id,
          wsUrl: conn.wsUrl,
          token: conn.wsToken,
          protocolVersion: conn.protocolVersion,
          deviceId: conn.deviceId,
          clientId: conn.clientId,
          boardName: conn.boardName,
          firmwareVersion: conn.firmwareVersion,
          maxTextLength: bot.maxTextLength,
          botId: bot.id,
          musicApiUrl: bot.musicApiUrl,
          language: bot.language,
          volume: msg.volume,
          muted: msg.muted,
        });
        break;
      }
      case "bridge_disconnect":
        this.closeUpstream();
        this.sendToClient({ type: "bridge_closed", reason: "client_disconnect" });
        break;
      case "send_text": {
        const text =
          typeof msg.text === "string"
            ? msg.text.trim().slice(0, this.maxTextLength)
            : "";
        if (!text || !this.ready) return;
        // Port of Protocol::SendWakeWordDetected (listen/detect) for text input
        this.sendUpstreamJson(
          {
            session_id: this.sessionId,
            type: "listen",
            state: "detect",
            text,
          },
          `listen/detect ("${text.slice(0, 40)}")`
        );
        break;
      }
      case "start_listening": {
        if (!this.ready) return;
        this.pcmUplinkBuffer = Buffer.alloc(0);
        this.listenStartMs = Date.now();
        this.sendUpstreamJson(
          {
            session_id: this.sessionId,
            type: "listen",
            state: "start",
            mode: msg.mode === "auto" ? "auto" : "manual",
          },
          `listen/start (${msg.mode})`
        );
        break;
      }
      case "stop_listening": {
        if (!this.ready) return;
        this.flushPendingUplinkPcm();
        this.sendUpstreamJson(
          {
            session_id: this.sessionId,
            type: "listen",
            state: "stop",
          },
          "listen/stop"
        );
        break;
      }
      case "abort": {
        if (!this.ready) return;
        this.pcmUplinkBuffer = Buffer.alloc(0);
        const abortMsg: Record<string, unknown> = {
          session_id: this.sessionId,
          type: "abort",
        };
        if (msg.reason) {
          abortMsg.reason = msg.reason;
        }
        this.sendUpstreamJson(abortMsg, "abort");
        break;
      }
      case "set_volume": {
        if (typeof msg.volume === "number" && Number.isFinite(msg.volume)) {
          this.volume = Math.max(0, Math.min(100, Math.round(msg.volume)));
        }
        break;
      }
      case "set_muted": {
        this.muted = Boolean(msg.muted);
        if (this.muted) {
          this.releaseDecoder();
        }
        this.logProtocol("sys", `Audio downlink ${this.muted ? "muted (skipping decode & stream)" : "unmuted"}`);
        break;
      }
    }
  }

  private handleClientBinary(pcmChunk: Buffer): void {
    if (
      !this.ready ||
      !this.upstreamWs ||
      this.upstreamWs.readyState !== WebSocket.OPEN ||
      pcmChunk.length === 0
    ) {
      return;
    }

    if (!this.opusEncoder) {
      this.opusEncoder = new OpusScript(
        UPLINK_SAMPLE_RATE,
        1,
        OpusScript.Application.AUDIO
      );
    }

    this.pcmUplinkBuffer =
      this.pcmUplinkBuffer.length > 0
        ? Buffer.concat([this.pcmUplinkBuffer, pcmChunk])
        : pcmChunk;

    while (this.pcmUplinkBuffer.length >= UPLINK_FRAME_BYTES) {
      const frame = this.pcmUplinkBuffer.subarray(0, UPLINK_FRAME_BYTES);
      this.pcmUplinkBuffer = this.pcmUplinkBuffer.subarray(UPLINK_FRAME_BYTES);
      this.encodeAndSendPcmFrame(frame);
    }
  }

  private flushPendingUplinkPcm(): void {
    if (this.pcmUplinkBuffer.length === 0) return;
    if (
      this.ready &&
      this.upstreamWs &&
      this.upstreamWs.readyState === WebSocket.OPEN &&
      this.opusEncoder
    ) {
      const padded = Buffer.alloc(UPLINK_FRAME_BYTES);
      this.pcmUplinkBuffer.copy(padded, 0, 0, Math.min(this.pcmUplinkBuffer.length, UPLINK_FRAME_BYTES));
      this.encodeAndSendPcmFrame(padded);
    }
    this.pcmUplinkBuffer = Buffer.alloc(0);
  }

  private encodeAndSendPcmFrame(pcmFrame: Buffer): void {
    if (!this.opusEncoder || !this.upstreamWs || this.upstreamWs.readyState !== WebSocket.OPEN) {
      return;
    }
    try {
      const opusPacket = this.opusEncoder.encode(pcmFrame, UPLINK_FRAME_SAMPLES);
      const timestampMs = this.listenStartMs > 0 ? Date.now() - this.listenStartMs : 0;
      const framed = encodeBinaryAudioFrame(
        this.protocolVersion,
        Buffer.from(opusPacket),
        timestampMs
      );
      this.upstreamWs.send(framed, { binary: true });
    } catch (err) {
      this.logProtocol("sys", `Opus encode error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private connectUpstream(config: BridgeConnectPayload): void {
    this.closeUpstream();

    const wsUrl = (config.wsUrl || "").trim();
    if (!wsUrl.startsWith("ws://") && !wsUrl.startsWith("wss://")) {
      this.sendToClient({
        type: "bridge_error",
        message: "WebSocket URL không hợp lệ (cần bắt đầu bằng ws:// hoặc wss://).",
      });
      return;
    }

    this.config = config;
    this.protocolVersion =
      config.protocolVersion === 2 || config.protocolVersion === 3
        ? config.protocolVersion
        : 1;
    this.maxTextLength =
      typeof config.maxTextLength === "number" &&
      Number.isInteger(config.maxTextLength) &&
      config.maxTextLength >= 1
        ? Math.min(1000, config.maxTextLength)
        : DEFAULT_MAX_TEXT_LENGTH;
    this.volume =
      typeof config.volume === "number" && Number.isFinite(config.volume)
        ? Math.max(0, Math.min(100, Math.round(config.volume)))
        : 80;
    this.muted = Boolean(config.muted);
    this.sessionId = "";
    this.ready = false;

    const headers: Record<string, string> = {
      "Protocol-Version": String(this.protocolVersion),
      "Device-Id": config.deviceId.trim().toLowerCase(),
      "Client-Id": config.clientId.trim(),
    };

    const rawToken = (config.token || "").trim();
    if (rawToken.length > 0) {
      headers.Authorization = rawToken.includes(" ")
        ? rawToken
        : `Bearer ${rawToken}`;
    }

    this.sendToClient({ type: "bridge_connecting" });
    this.logProtocol("sys", `Connecting upstream WebSocket v${this.protocolVersion}`, {
      connectionId: config.connectionId,
      wsUrl,
      headers: {
        ...headers,
        Authorization: headers.Authorization ? "Bearer ***" : undefined,
      },
    });

    let ws: WebSocket;
    try {
      ws = new WebSocket(wsUrl, {
        headers,
        handshakeTimeout: 10_000,
      });
    } catch (err) {
      this.sendToClient({
        type: "bridge_error",
        message: "Không thể khởi tạo kết nối WebSocket.",
        detail: err instanceof Error ? err.message : String(err),
      });
      return;
    }

    this.upstreamWs = ws;

    ws.on("open", () => {
      if (this.upstreamWs !== ws) return;

      // Exact hello payload matching main/protocols/websocket_protocol.cc GetHelloMessage()
      const helloPayload = {
        type: "hello",
        version: this.protocolVersion,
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

      this.sendUpstreamJson(helloPayload, "hello (client handshake)");

      this.helloTimer = setTimeout(() => {
        if (!this.ready && this.upstreamWs === ws) {
          this.sendToClient({
            type: "bridge_error",
            message: "Server không phản hồi handshake hello trong 10 giây.",
          });
          this.closeUpstream();
        }
      }, HELLO_TIMEOUT_MS);
    });

    ws.on("message", (data, isBinary) => {
      if (this.upstreamWs !== ws) return;
      const buf = rawDataToBuffer(data);
      if (isBinary) {
        this.handleUpstreamBinary(buf);
      } else {
        this.handleUpstreamText(buf.toString("utf8"));
      }
    });

    ws.on("close", (code, reasonBuf) => {
      if (this.upstreamWs !== ws) return;
      const reason = reasonBuf.toString("utf8");
      this.logProtocol("sys", `Upstream closed (code=${code}${reason ? `, reason=${reason}` : ""})`);
      this.releaseUpstreamResources();
      this.sendToClient({
        type: "bridge_closed",
        code,
        reason: reason || undefined,
      });
    });

    ws.on("error", (err) => {
      if (this.upstreamWs !== ws) return;
      this.logProtocol("sys", `Upstream error: ${err.message}`);
      this.sendToClient({
        type: "bridge_error",
        message: "Không thể kết nối tới máy chủ chat. Vui lòng thử lại sau.",
        detail: DEBUG_PROTOCOL ? `${err.message} (${wsUrl})` : undefined,
      });
    });
  }

  private handleUpstreamText(raw: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      this.logProtocol("in", "Invalid JSON from upstream", raw.slice(0, 200));
      return;
    }

    const type = typeof msg.type === "string" ? msg.type : "";
    if (!type) {
      this.logProtocol("in", "Missing message type", msg);
      return;
    }

    if (type === "hello") {
      this.handleServerHello(msg);
      return;
    }

    if (type === "mcp") {
      this.logProtocol("in", "mcp request", msg);
      const activeWs = this.upstreamWs;
      void handleMcpRequest(msg.payload, {
        boardName: this.config?.boardName || "xiaozhi-web",
        firmwareVersion: this.config?.firmwareVersion || "2.6.0",
        getVolume: () => this.volume,
        setVolume: (nextVol) => {
          this.volume = nextVol;
          this.sendToClient({ type: "mcp_volume_changed", volume: nextVol });
        },
        getCurrentTrack: () => this.currentTrack,
        playSong: async (songName, artistName) => {
          const tracks = await searchMusic({
            botId: this.config?.botId || "vi",
            query: songName,
            artist: artistName,
            language: this.config?.language,
            musicApiUrl: this.config?.musicApiUrl,
            limit: 1,
          });
          const track = tracks[0] ?? null;
          if (track && this.upstreamWs === activeWs) {
            this.currentTrack = track;
            this.sendToClient({ type: "mcp_music_play", track });
          }
          return track;
        },
        searchSongs: async (query) => {
          const tracks = await searchMusic({
            botId: this.config?.botId || "vi",
            query,
            language: this.config?.language,
            musicApiUrl: this.config?.musicApiUrl,
            limit: 6,
          });
          if (this.upstreamWs === activeWs) {
            this.sendToClient({ type: "mcp_music_results", query, tracks });
          }
          return tracks;
        },
        controlMusic: (action) => {
          if (action === "stop") {
            this.currentTrack = null;
          }
          this.sendToClient({ type: "mcp_music_control", action });
        },
      }).then((mcpResponse) => {
        if (mcpResponse && this.upstreamWs === activeWs) {
          this.sendUpstreamJson(
            {
              session_id: this.sessionId,
              type: "mcp",
              payload: mcpResponse,
            },
            "mcp response"
          );
        }
      });
      return;
    }

    const stateTag = typeof msg.state === "string" ? `/${msg.state}` : "";
    this.logProtocol("in", `${type}${stateTag}`, msg);
    this.sendToClient({
      type: "xiaozhi_json",
      payload: msg,
    });
  }

  private handleServerHello(msg: Record<string, unknown>): void {
    this.logProtocol("in", "hello (server ack)", msg);
    if (msg.transport !== "websocket") {
      this.sendToClient({
        type: "bridge_error",
        message: `Transport không được hỗ trợ trong server hello: ${String(msg.transport)}`,
      });
      this.closeUpstream();
      return;
    }

    if (this.helloTimer) {
      clearTimeout(this.helloTimer);
      this.helloTimer = null;
    }

    this.sessionId = typeof msg.session_id === "string" ? msg.session_id : "";

    const audioParams =
      msg.audio_params && typeof msg.audio_params === "object"
        ? (msg.audio_params as Record<string, unknown>)
        : {};
    this.serverSampleRate = toValidOpusSampleRate(audioParams.sample_rate);
    this.serverFrameDuration =
      typeof audioParams.frame_duration === "number" && audioParams.frame_duration > 0
        ? audioParams.frame_duration
        : OPUS_FRAME_DURATION_MS;

    this.releaseCodecs();
    // Codecs are created lazily: decoder only when unmuted, encoder only when mic audio arrives.

    this.ready = true;
    const connId = this.config?.connectionId || "";
    if (connId) {
      if (this.activeConnId && this.activeConnId !== connId) {
        unmarkConnectionActive(this.activeConnId);
      }
      if (this.activeConnId !== connId) {
        markConnectionActive(connId);
        this.activeConnId = connId;
      }
    }
    this.sendToClient({
      type: "bridge_ready",
      sessionId: this.sessionId,
      connectionId: connId,
      serverSampleRate: this.serverSampleRate,
      serverFrameDuration: this.serverFrameDuration,
    });
  }

  private handleUpstreamBinary(data: Buffer): void {
    if (this.clientWs.readyState !== WebSocket.OPEN) {
      return;
    }

    // Fast path: when muted on protocol v1 (raw Opus), skip all decoding & client streaming.
    if (this.muted && this.protocolVersion === 1) {
      return;
    }

    const frame = decodeBinaryAudioFrame(this.protocolVersion, data);
    if (!frame || frame.payload.length === 0) {
      return;
    }

    // In v2/v3, type === 1 can carry JSON; type === 0 is Opus audio.
    if (frame.type === 1) {
      this.handleUpstreamText(frame.payload.toString("utf8"));
      return;
    }

    if (this.muted) {
      return;
    }

    if (!this.opusDecoder) {
      this.opusDecoder = new OpusScript(
        this.serverSampleRate,
        1,
        OpusScript.Application.AUDIO
      );
    }

    try {
      const pcm = this.opusDecoder.decode(frame.payload);
      if (pcm.length > 0 && this.clientWs.readyState === WebSocket.OPEN) {
        this.clientWs.send(pcm, { binary: true });
      }
    } catch (err) {
      this.logProtocol("sys", `Opus decode error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private releaseDecoder(): void {
    if (this.opusDecoder) {
      try {
        this.opusDecoder.delete();
      } catch {
        // Ignore WASM teardown error
      }
      this.opusDecoder = null;
    }
  }

  private releaseCodecs(): void {
    if (this.opusEncoder) {
      try {
        this.opusEncoder.delete();
      } catch {
        // Ignore WASM teardown error
      }
      this.opusEncoder = null;
    }
    this.releaseDecoder();
  }

  private releaseUpstreamResources(): void {
    if (this.helloTimer) {
      clearTimeout(this.helloTimer);
      this.helloTimer = null;
    }
    if (this.activeConnId) {
      unmarkConnectionActive(this.activeConnId);
      this.activeConnId = null;
    }
    this.upstreamWs = null;
    this.ready = false;
    this.pcmUplinkBuffer = Buffer.alloc(0);
    this.releaseCodecs();
  }

  private closeUpstream(): void {
    const ws = this.upstreamWs;
    this.releaseUpstreamResources();
    if (ws) {
      ws.removeAllListeners();
      try {
        ws.close();
      } catch {
        ws.terminate();
      }
    }
  }

  private cleanup(): void {
    this.closeUpstream();
  }
}
