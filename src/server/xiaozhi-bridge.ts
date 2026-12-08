import OpusScript from "opusscript";
import WebSocket, { type RawData } from "ws";
import { handleMcpRequest } from "../lib/mcp-handler";
import {
  decodeBinaryAudioFrame,
  encodeBinaryAudioFrame,
} from "../lib/ws-binary-framing";
import {
  DEFAULT_MAX_TEXT_LENGTH,
  OPUS_FRAME_DURATION_MS,
  UPLINK_FRAME_SAMPLES,
  UPLINK_SAMPLE_RATE,
  isBotId,
  type BotConfig,
  type BotConnection,
  type BotId,
  type BridgeConnectPayload,
  type BridgeToClientMessage,
  type ClientToBridgeMessage,
  type MusicTrack,
  type ProtocolVersion,
} from "../lib/xiaozhi-types";
import { markConnectionActive, unmarkConnectionActive } from "./active-connections";
import {
  loadBot,
  pickSmartAvailableConnection,
  resolveBotConnection,
} from "./bot-store";
import { notifyCircuitBreakerOpened } from "./health-monitor";
import { searchMusic } from "./music-service";
import {
  acquireIpWsSlot,
  checkIpMessageRateLimit,
  releaseIpWsSlot,
} from "./rate-limiter";
import {
  loadGuardConfig,
  recordChatMessage,
  recordChatSession,
  recordConnectionHandshakeErrorStat,
  recordFailoverEvent,
  recordIdleDisconnectEvent,
} from "./stats-store";
import {
  recordRealtimeHandshakeFailure,
  recordRealtimeHandshakeSuccess,
} from "./telegram-store";

type OpusSampleRate = 8000 | 12000 | 16000 | 24000 | 48000;

const UPLINK_FRAME_BYTES = UPLINK_FRAME_SAMPLES * 2; // 16-bit PCM mono = 1920 bytes
const HELLO_TIMEOUT_MS = 10_000;
const MAX_FAILOVER_ATTEMPTS = 3;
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

interface PendingConnectContext {
  bot: BotConfig;
  conn: BotConnection;
  failedIds: Set<string>;
  volume?: number;
  muted?: boolean;
  startedAt: number;
}

export class XiaozhiBridgeSession {
  private readonly clientWs: WebSocket;
  private readonly clientIp: string;
  private ipSlotHeld = false;
  private clientClosed = false;

  private upstreamWs: WebSocket | null = null;
  private helloTimer: NodeJS.Timeout | null = null;
  private idleTimer: NodeJS.Timeout | null = null;
  private pendingConnect: PendingConnectContext | null = null;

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
  private activeBotId: BotId | null = null;
  private lastTextSentAt = 0;

  private opusEncoder: OpusScript | null = null;
  private opusDecoder: OpusScript | null = null;
  private pcmUplinkBuffer: Buffer = Buffer.alloc(0);

  constructor(clientWs: WebSocket, clientIp = "unknown") {
    this.clientWs = clientWs;
    this.clientIp = clientIp;

    const slot = acquireIpWsSlot(this.clientIp);
    if (!slot.allowed) {
      this.sendToClient({
        type: "bridge_error",
        message: `Bạn đang mở quá nhiều phiên chat cùng lúc (tối đa ${slot.limit} tab). Vui lòng đóng bớt tab cũ rồi thử lại.`,
      });
      try {
        this.clientWs.close(1008, "too_many_connections");
      } catch {
        this.clientWs.terminate();
      }
      return;
    }
    this.ipSlotHeld = true;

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

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private touchIdleTimer(): void {
    this.clearIdleTimer();
    if (!this.ready || this.clientClosed) return;
    const idleSec = loadGuardConfig().idleTimeoutSeconds;
    if (idleSec <= 0) return;

    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (!this.ready || this.clientClosed) return;
      this.logProtocol("sys", `Releasing idle upstream session after ${idleSec}s`);
      try {
        recordIdleDisconnectEvent();
      } catch {
        // Ignore stats error
      }
      this.closeUpstream();
      this.sendToClient({ type: "bridge_closed", reason: "idle_timeout" });
    }, idleSec * 1000);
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
        this.startUpstreamAttempt(bot, conn, new Set<string>(), msg.volume, msg.muted);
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

        const rate = checkIpMessageRateLimit(this.clientIp);
        if (!rate.allowed) {
          this.sendToClient({
            type: "bridge_error",
            message:
              this.config?.botId === "en"
                ? `Too many messages (limit ${rate.limit}/min). Please wait a few seconds.`
                : `Bạn gửi tin nhắn quá nhanh (tối đa ${rate.limit} lần/phút). Vui lòng chờ vài giây.`,
          });
          return;
        }

        this.touchIdleTimer();
        this.lastTextSentAt = Date.now();
        if (this.config) {
          try {
            recordChatMessage(
              this.config.botId,
              this.config.connectionId,
              this.config.connectionLabel,
              "text"
            );
          } catch {
            // Ignore stats failure
          }
        }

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

        const rate = checkIpMessageRateLimit(this.clientIp);
        if (!rate.allowed) {
          this.sendToClient({
            type: "bridge_error",
            message:
              this.config?.botId === "en"
                ? `Too many voice turns (limit ${rate.limit}/min). Please wait a few seconds.`
                : `Bạn thao tác quá nhanh (tối đa ${rate.limit} lần/phút). Vui lòng chờ vài giây.`,
          });
          return;
        }

        this.touchIdleTimer();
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
        this.touchIdleTimer();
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
        this.touchIdleTimer();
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
        this.logProtocol(
          "sys",
          `Audio downlink ${this.muted ? "muted (skipping decode & stream)" : "unmuted"}`
        );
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

    this.touchIdleTimer();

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
      this.pcmUplinkBuffer.copy(
        padded,
        0,
        0,
        Math.min(this.pcmUplinkBuffer.length, UPLINK_FRAME_BYTES)
      );
      this.encodeAndSendPcmFrame(padded);
    }
    this.pcmUplinkBuffer = Buffer.alloc(0);
  }

  private encodeAndSendPcmFrame(pcmFrame: Buffer): void {
    if (
      !this.opusEncoder ||
      !this.upstreamWs ||
      this.upstreamWs.readyState !== WebSocket.OPEN
    ) {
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
      this.logProtocol(
        "sys",
        `Opus encode error: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  private startUpstreamAttempt(
    bot: BotConfig,
    conn: BotConnection,
    failedIds: Set<string>,
    volume?: number,
    muted?: boolean
  ): void {
    if (this.clientClosed) return;
    const isInitialAttempt = failedIds.size === 0;
    this.pendingConnect = {
      bot,
      conn,
      failedIds,
      volume,
      muted,
      startedAt: Date.now(),
    };

    this.connectUpstream(
      {
        connectionId: conn.id,
        connectionLabel: conn.label,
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
        volume,
        muted,
      },
      isInitialAttempt
    );
  }

  /**
   * Handles a handshake failure before bridge_ready: records failure for Circuit Breaker
   * and seamlessly fails over to another healthy/idle connection when available.
   */
  private handleHandshakeFailure(
    reason: string,
    clientMessage: string,
    detail?: string
  ): void {
    const ctx = this.pendingConnect;
    this.pendingConnect = null;
    this.closeUpstream();

    if (this.clientClosed) return;

    if (ctx) {
      try {
        recordConnectionHandshakeErrorStat(ctx.bot.id, ctx.conn.id, ctx.conn.label);
        const cb = recordRealtimeHandshakeFailure(ctx.bot.id, ctx.conn, reason);
        if (cb.circuitJustOpened) {
          void notifyCircuitBreakerOpened(
            ctx.bot.id,
            ctx.conn,
            reason,
            cb.consecutiveFailures
          );
        }
      } catch {
        // Never block failover on stats write errors
      }

      ctx.failedIds.add(ctx.conn.id);
      if (ctx.failedIds.size < MAX_FAILOVER_ATTEMPTS) {
        const freshBot = loadBot(ctx.bot.id);
        const fallbackConn = pickSmartAvailableConnection(freshBot, ctx.failedIds);
        if (fallbackConn) {
          try {
            recordFailoverEvent();
          } catch {
            // Ignore stats failure
          }
          this.logProtocol(
            "sys",
            `Failover: ${ctx.conn.label} (${reason}) -> ${fallbackConn.label}`
          );
          this.startUpstreamAttempt(
            freshBot,
            fallbackConn,
            ctx.failedIds,
            ctx.volume,
            ctx.muted
          );
          return;
        }
      }
    }

    this.sendToClient({
      type: "bridge_error",
      message: clientMessage,
      detail: DEBUG_PROTOCOL ? detail : undefined,
    });
  }

  private connectUpstream(config: BridgeConnectPayload, notifyConnecting: boolean): void {
    this.closeUpstream(false);

    const wsUrl = (config.wsUrl || "").trim();
    if (!wsUrl.startsWith("ws://") && !wsUrl.startsWith("wss://")) {
      this.handleHandshakeFailure(
        "WebSocket URL không hợp lệ",
        "WebSocket URL không hợp lệ (cần bắt đầu bằng ws:// hoặc wss://)."
      );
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
      headers.Authorization = rawToken.includes(" ") ? rawToken : `Bearer ${rawToken}`;
    }

    if (notifyConnecting) {
      this.sendToClient({ type: "bridge_connecting" });
    }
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
      const msg = err instanceof Error ? err.message : String(err);
      this.handleHandshakeFailure(
        msg,
        "Không thể khởi tạo kết nối WebSocket.",
        msg
      );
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
          this.handleHandshakeFailure(
            "Server không phản hồi hello trong 10s",
            "Server không phản hồi handshake hello trong 10 giây."
          );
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

    ws.on("unexpected-response", (_req, res) => {
      if (this.upstreamWs !== ws) return;
      const code = res.statusCode ?? 0;
      this.logProtocol("sys", `Upstream unexpected HTTP ${code}`);
      this.handleHandshakeFailure(
        `HTTP ${code}`,
        "Không thể kết nối tới máy chủ chat. Vui lòng thử lại sau.",
        `HTTP ${code} (${wsUrl})`
      );
    });

    ws.on("close", (code, reasonBuf) => {
      if (this.upstreamWs !== ws) return;
      const reason = reasonBuf.toString("utf8");
      this.logProtocol(
        "sys",
        `Upstream closed (code=${code}${reason ? `, reason=${reason}` : ""})`
      );
      if (!this.ready && this.pendingConnect) {
        this.handleHandshakeFailure(
          `WS đóng sớm (code=${code}${reason ? `, ${reason}` : ""})`,
          "Không thể kết nối tới máy chủ chat. Vui lòng thử lại sau."
        );
        return;
      }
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
      if (!this.ready && this.pendingConnect) {
        this.handleHandshakeFailure(
          err.message,
          "Không thể kết nối tới máy chủ chat. Vui lòng thử lại sau.",
          `${err.message} (${wsUrl})`
        );
        return;
      }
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

    this.touchIdleTimer();

    // Count voice transcripts (ignore echo right after typed send_text)
    if (
      type === "stt" &&
      typeof msg.text === "string" &&
      msg.text.trim() &&
      Date.now() - this.lastTextSentAt > 4000 &&
      this.config
    ) {
      try {
        recordChatMessage(
          this.config.botId,
          this.config.connectionId,
          this.config.connectionLabel,
          "voice"
        );
      } catch {
        // Ignore stats error
      }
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
      this.handleHandshakeFailure(
        `Unsupported transport: ${String(msg.transport)}`,
        `Transport không được hỗ trợ trong server hello: ${String(msg.transport)}`
      );
      return;
    }

    if (this.helloTimer) {
      clearTimeout(this.helloTimer);
      this.helloTimer = null;
    }

    const ctx = this.pendingConnect;
    this.pendingConnect = null;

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
    this.ready = true;

    const connId = this.config?.connectionId || "";
    const botId = this.config?.botId || null;
    if (connId && botId) {
      if (this.activeConnId && this.activeConnId !== connId) {
        unmarkConnectionActive(this.activeConnId, this.activeBotId ?? undefined);
      }
      if (this.activeConnId !== connId) {
        markConnectionActive(connId, botId);
        this.activeConnId = connId;
        this.activeBotId = botId;
      }

      if (ctx) {
        const latencyMs = Math.max(1, Date.now() - ctx.startedAt);
        try {
          recordChatSession(botId, connId, ctx.conn.label);
          recordRealtimeHandshakeSuccess(botId, ctx.conn, latencyMs);
        } catch {
          // Ignore stats error
        }
      }
    }

    this.touchIdleTimer();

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

    this.touchIdleTimer();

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
      this.logProtocol(
        "sys",
        `Opus decode error: ${err instanceof Error ? err.message : String(err)}`
      );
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
    this.clearIdleTimer();
    if (this.activeConnId) {
      unmarkConnectionActive(this.activeConnId, this.activeBotId ?? undefined);
      this.activeConnId = null;
      this.activeBotId = null;
    }
    this.upstreamWs = null;
    this.ready = false;
    this.pcmUplinkBuffer = Buffer.alloc(0);
    this.releaseCodecs();
  }

  private closeUpstream(clearPending = true): void {
    if (clearPending) {
      this.pendingConnect = null;
    }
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
    this.clientClosed = true;
    this.closeUpstream(true);
    if (this.ipSlotHeld) {
      this.ipSlotHeld = false;
      releaseIpWsSlot(this.clientIp);
    }
  }
}
