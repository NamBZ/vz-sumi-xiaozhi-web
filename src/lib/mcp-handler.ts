import type { MusicControlAction, MusicTrack } from "./xiaozhi-types";

/**
 * Device-side MCP JSON-RPC 2.0 handler ported from main/mcp_server.cc & docs/mcp-protocol.md,
 * extended with ESP32 XiaoZhi music tools (self.music.play_song / search_songs / control).
 * Supports both legacy (2024-11-05) and modern (2026-07-28) XiaoZhi MCP revisions.
 */

const MODERN_VERSION = "2026-07-28";
const LEGACY_VERSION = "2024-11-05";
const SUPPORTED_VERSIONS = [MODERN_VERSION, LEGACY_VERSION];
const META_PROTOCOL_VERSION = "io.modelcontextprotocol/protocolVersion";
const META_CLIENT_CAPABILITIES = "io.modelcontextprotocol/clientCapabilities";
const META_SERVER_INFO = "io.modelcontextprotocol/serverInfo";

export interface WebMcpContext {
  boardName: string;
  firmwareVersion: string;
  getVolume: () => number;
  setVolume: (volume: number) => void;
  getCurrentTrack: () => MusicTrack | null;
  playSong: (songName: string, artistName?: string) => Promise<MusicTrack | null>;
  searchSongs: (query: string) => Promise<MusicTrack[]>;
  controlMusic: (action: MusicControlAction) => void;
}

interface JsonRpcRequest {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: Record<string, unknown>;
}

const WEB_TOOLS = [
  {
    name: "self.get_device_status",
    description:
      "Provides real-time information of the web client device, including speaker volume, network status, and currently loaded music track.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "self.audio_speaker.set_volume",
    description:
      "Set the volume of the web audio speaker (0 to 100). Call self.get_device_status first if current volume is unknown.",
    inputSchema: {
      type: "object",
      properties: {
        volume: {
          type: "integer",
          minimum: 0,
          maximum: 100,
        },
      },
      required: ["volume"],
    },
  },
  {
    name: "self.music.play_song",
    description:
      "Search and play a song on this device's music player. Use this whenever the user asks to listen to music or play a specific song or artist.",
    inputSchema: {
      type: "object",
      properties: {
        song_name: {
          type: "string",
          description: "The song title or keywords to search and play.",
        },
        artist_name: {
          type: "string",
          description: "Optional artist or singer name to refine the search.",
        },
      },
      required: ["song_name"],
    },
  },
  {
    name: "self.music.search_songs",
    description:
      "Search for songs and display matching results on the user's screen without immediately playing.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Song title, artist name, or keywords to search.",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "self.music.control",
    description:
      "Control music playback on the device: pause, resume, or stop the currently playing song.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["pause", "resume", "stop"],
          description: "Playback control action: pause, resume, or stop.",
        },
      },
      required: ["action"],
    },
  },
];

function isValidRpcId(id: unknown): id is string | number {
  if (typeof id === "string") return true;
  if (typeof id === "number") {
    return Number.isInteger(id) && Math.abs(id) <= Number.MAX_SAFE_INTEGER;
  }
  return false;
}

function makeResult(
  id: string | number,
  modern: boolean,
  ctx: WebMcpContext,
  body: Record<string, unknown>
): Record<string, unknown> {
  if (modern) {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        resultType: "complete",
        ...body,
        _meta: {
          [META_SERVER_INFO]: {
            name: ctx.boardName,
            version: ctx.firmwareVersion,
          },
        },
      },
    };
  }
  return {
    jsonrpc: "2.0",
    id,
    result: body,
  };
}

function makeError(
  id: string | number | undefined,
  code: number,
  message: string,
  data?: unknown
): Record<string, unknown> {
  const err: Record<string, unknown> = { code, message };
  if (data !== undefined) {
    err.data = data;
  }
  const resp: Record<string, unknown> = {
    jsonrpc: "2.0",
    error: err,
  };
  if (id !== undefined) {
    resp.id = id;
  }
  return resp;
}

/**
 * Processes an incoming `payload` from a XiaoZhi `{ type: "mcp", payload }` message.
 * Returns the JSON-RPC response payload object to send back, or null for notifications.
 */
export async function handleMcpRequest(
  rawPayload: unknown,
  ctx: WebMcpContext
): Promise<Record<string, unknown> | null> {
  if (!rawPayload || typeof rawPayload !== "object") {
    return makeError(undefined, -32600, "Invalid Request");
  }

  const req = rawPayload as JsonRpcRequest;
  if (req.jsonrpc !== "2.0" || typeof req.method !== "string") {
    return makeError(
      isValidRpcId(req.id) ? req.id : undefined,
      -32600,
      "Invalid Request"
    );
  }

  if (req.id === undefined) {
    return null;
  }
  if (!isValidRpcId(req.id)) {
    return makeError(undefined, -32600, "Invalid request ID");
  }

  const id = req.id;
  const method = req.method;
  if (method.startsWith("notifications/")) {
    return null;
  }

  const params =
    req.params && typeof req.params === "object" ? req.params : {};
  const meta =
    params._meta && typeof params._meta === "object"
      ? (params._meta as Record<string, unknown>)
      : undefined;

  const metaVersion = meta?.[META_PROTOCOL_VERSION];
  const metaCaps = meta?.[META_CLIENT_CAPABILITIES];
  const modern =
    method === "server/discover" ||
    metaVersion !== undefined ||
    metaCaps !== undefined ||
    meta?.["io.modelcontextprotocol/clientInfo"] !== undefined;

  if (modern) {
    if (typeof metaVersion !== "string" || !metaCaps || typeof metaCaps !== "object") {
      return makeError(id, -32602, "Missing or invalid MCP request metadata");
    }
    if (metaVersion !== MODERN_VERSION) {
      return makeError(id, -32022, "Unsupported protocol version", {
        supported: SUPPORTED_VERSIONS,
        requested: metaVersion,
      });
    }
  }

  if (method === "initialize" && !modern) {
    return makeResult(id, false, ctx, {
      protocolVersion: LEGACY_VERSION,
      capabilities: { tools: {} },
      serverInfo: {
        name: ctx.boardName,
        version: ctx.firmwareVersion,
      },
    });
  }

  if (method === "server/discover") {
    return makeResult(id, true, ctx, {
      supportedVersions: SUPPORTED_VERSIONS,
      capabilities: { tools: {} },
      ttlMs: 60000,
      cacheScope: "private",
    });
  }

  if (method === "tools/list") {
    if (modern) {
      return makeResult(id, true, ctx, {
        tools: WEB_TOOLS,
        ttlMs: 60000,
        cacheScope: "private",
      });
    }
    return makeResult(id, false, ctx, {
      tools: WEB_TOOLS,
    });
  }

  if (method === "tools/call") {
    const toolName = params.name;
    const args =
      params.arguments && typeof params.arguments === "object"
        ? (params.arguments as Record<string, unknown>)
        : {};

    if (typeof toolName !== "string") {
      return makeError(id, -32602, "Invalid tool name");
    }

    if (toolName === "self.get_device_status") {
      const track = ctx.getCurrentTrack();
      const statusJson = JSON.stringify({
        audio_speaker: { volume: ctx.getVolume() },
        music: track
          ? { title: track.title, artist: track.artist, source: track.source }
          : null,
        network: { type: "wifi", ssid: "WebBrowser", signal: "strong" },
        system: { reset_reason: "power-on", platform: "xiaozhi-web" },
      });
      return makeResult(id, modern, ctx, {
        content: [{ type: "text", text: statusJson }],
        isError: false,
      });
    }

    if (toolName === "self.audio_speaker.set_volume") {
      const vol = args.volume;
      if (typeof vol !== "number" || !Number.isFinite(vol) || vol < 0 || vol > 100) {
        return makeError(id, -32602, "volume must be an integer between 0 and 100");
      }
      ctx.setVolume(Math.round(vol));
      return makeResult(id, modern, ctx, {
        content: [{ type: "text", text: "true" }],
        isError: false,
      });
    }

    if (toolName === "self.music.play_song") {
      const songName = typeof args.song_name === "string" ? args.song_name.trim() : "";
      const artistName =
        typeof args.artist_name === "string" ? args.artist_name.trim() : undefined;
      if (!songName) {
        return makeError(id, -32602, "Missing required argument: song_name");
      }

      const track = await ctx.playSong(songName, artistName || undefined);
      if (!track) {
        return makeResult(id, modern, ctx, {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                success: false,
                message: `No playable song found for "${songName}"`,
              }),
            },
          ],
          isError: true,
        });
      }

      return makeResult(id, modern, ctx, {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              success: true,
              status: "playing",
              title: track.title,
              artist: track.artist,
              is_preview: Boolean(track.isPreview),
              source: track.source,
            }),
          },
        ],
        isError: false,
      });
    }

    if (toolName === "self.music.search_songs") {
      const query = typeof args.query === "string" ? args.query.trim() : "";
      if (!query) {
        return makeError(id, -32602, "Missing required argument: query");
      }

      const tracks = await ctx.searchSongs(query);
      return makeResult(id, modern, ctx, {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              query,
              count: tracks.length,
              songs: tracks.slice(0, 5).map((t) => ({
                title: t.title,
                artist: t.artist,
              })),
            }),
          },
        ],
        isError: false,
      });
    }

    if (toolName === "self.music.control") {
      const action = args.action;
      if (action !== "pause" && action !== "resume" && action !== "stop") {
        return makeError(id, -32602, "action must be one of: pause, resume, stop");
      }
      ctx.controlMusic(action);
      return makeResult(id, modern, ctx, {
        content: [{ type: "text", text: JSON.stringify({ success: true, action }) }],
        isError: false,
      });
    }

    return makeError(id, -32602, `Unknown tool: ${toolName}`);
  }

  return makeError(id, -32601, `Method not implemented: ${method}`);
}
