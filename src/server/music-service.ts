import type { BotId, LyricLine, MusicTrack } from "../lib/xiaozhi-types";

const LRC_LINE_REGEX = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;

/** Parses standard LRC lyric text into sorted timestamped lines (like ESP32 music display). */
export function parseLrcLyrics(raw: string): LyricLine[] {
  const lines: LyricLine[] = [];
  for (const row of raw.split(/\r?\n/)) {
    const matches = [...row.matchAll(LRC_LINE_REGEX)];
    if (matches.length === 0) continue;
    const text = row.replace(LRC_LINE_REGEX, "").trim();
    if (!text) continue;
    for (const m of matches) {
      const mins = Number.parseInt(m[1], 10);
      const secs = Number.parseInt(m[2], 10);
      const fracRaw = m[3] || "0";
      const frac =
        fracRaw.length === 3
          ? Number.parseInt(fracRaw, 10) / 1000
          : Number.parseInt(fracRaw.padEnd(2, "0"), 10) / 100;
      if (Number.isFinite(mins) && Number.isFinite(secs)) {
        lines.push({ timeSec: mins * 60 + secs + frac, text });
      }
    }
  }
  lines.sort((a, b) => a.timeSec - b.timeSec);
  return lines;
}

function resolveMaybeRelative(rawUrl: unknown, baseOrigin: string): string | undefined {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return undefined;
  try {
    return new URL(rawUrl.trim(), baseOrigin).toString();
  } catch {
    return undefined;
  }
}

function buildProxyAudioUrl(botId: BotId, targetUrl: string): string {
  return `/api/music/proxy?botId=${encodeURIComponent(botId)}&url=${encodeURIComponent(targetUrl)}`;
}

async function fetchLyricsIfAvailable(url: string): Promise<LyricLine[] | undefined> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(url, { signal: controller.signal, cache: "no-store" });
    if (!res.ok) return undefined;
    const text = await res.text();
    const parsed = parseLrcLyrics(text);
    return parsed.length > 0 ? parsed : undefined;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timeout);
  }
}

interface SearchOptions {
  botId: BotId;
  query: string;
  artist?: string;
  language?: string;
  musicApiUrl?: string;
  limit?: number;
}

function buildCustomEndpoint(baseUrl: string, song: string, artist?: string): string {
  const trimmed = baseUrl.trim();
  if (trimmed.includes("{song}")) {
    return trimmed
      .replace("{song}", encodeURIComponent(song))
      .replace("{artist}", encodeURIComponent(artist || ""));
  }
  const url = new URL(trimmed);
  if (!url.pathname.includes("stream_pcm") && (url.pathname === "/" || url.pathname === "")) {
    url.pathname = "/stream_pcm";
  }
  url.searchParams.set("song", song);
  if (artist?.trim()) {
    url.searchParams.set("artist", artist.trim());
  }
  if (!url.searchParams.has("url")) {
    url.searchParams.set("url", "true");
  }
  return url.toString();
}

async function searchCustomMusicServer(opts: SearchOptions): Promise<MusicTrack[]> {
  if (!opts.musicApiUrl?.trim()) return [];
  let endpoint: string;
  let origin: string;
  try {
    endpoint = buildCustomEndpoint(opts.musicApiUrl, opts.query, opts.artist);
    origin = new URL(opts.musicApiUrl).origin;
  } catch {
    return [];
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);

  try {
    const res = await fetch(endpoint, {
      signal: controller.signal,
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as Record<string, unknown>;

    const rawItems: Record<string, unknown>[] = [];
    for (const listKey of ["tracks", "songs", "results", "data"]) {
      if (Array.isArray(data[listKey])) {
        for (const item of data[listKey] as unknown[]) {
          if (item && typeof item === "object") {
            rawItems.push(item as Record<string, unknown>);
          }
        }
      }
    }
    if (rawItems.length === 0 && (data.audio_url || data.url || data.stream_url)) {
      rawItems.push(data);
    }

    const tracks: MusicTrack[] = [];
    for (let i = 0; i < rawItems.length; i++) {
      const item = rawItems[i];
      const rawAudio = item.audio_url ?? item.stream_url ?? item.url;
      const resolvedAudio = resolveMaybeRelative(rawAudio, origin);
      if (!resolvedAudio) continue;

      const resolvedCover = resolveMaybeRelative(
        item.cover_url ?? item.cover ?? item.artwork ?? item.image,
        origin
      );
      const resolvedLyric = resolveMaybeRelative(item.lyric_url ?? item.lrc_url, origin);
      let lyrics: LyricLine[] | undefined;
      if (typeof item.lyrics === "string" && item.lyrics.trim()) {
        const parsed = parseLrcLyrics(item.lyrics);
        if (parsed.length > 0) lyrics = parsed;
      } else if (resolvedLyric && i === 0) {
        lyrics = await fetchLyricsIfAvailable(resolvedLyric);
      }

      // Proxy through our server when audio is hosted on the same custom server origin
      // (avoids browser CORS and HTTP mixed-content issues on LAN ESP32 music servers).
      const audioSameOrigin = (() => {
        try {
          return new URL(resolvedAudio).origin === origin;
        } catch {
          return false;
        }
      })();

      const durationVal =
        typeof item.duration === "number"
          ? item.duration
          : typeof item.duration_sec === "number"
          ? item.duration_sec
          : undefined;

      tracks.push({
        id: String(item.id || `custom_${Date.now()}_${i}`),
        title: String(item.title || item.song || item.name || opts.query),
        artist: String(item.artist || item.singer || opts.artist || "Unknown"),
        album: typeof item.album === "string" ? item.album : undefined,
        coverUrl: resolvedCover,
        audioUrl: audioSameOrigin
          ? buildProxyAudioUrl(opts.botId, resolvedAudio)
          : resolvedAudio,
        durationSec: durationVal,
        isPreview: false,
        source: "custom",
        lyrics,
      });
    }

    return tracks.slice(0, opts.limit ?? 8);
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

interface ItunesResultItem {
  trackId?: number;
  trackName?: string;
  artistName?: string;
  collectionName?: string;
  previewUrl?: string;
  artworkUrl100?: string;
  trackTimeMillis?: number;
}

async function searchItunes(opts: SearchOptions): Promise<MusicTrack[]> {
  const term = [opts.query.trim(), opts.artist?.trim()].filter(Boolean).join(" ");
  if (!term) return [];

  const country =
    opts.botId === "vi" || (opts.language || "").toLowerCase().startsWith("vi")
      ? "VN"
      : "US";
  const limit = Math.max(1, Math.min(15, opts.limit ?? 8));
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(
    term
  )}&media=music&entity=song&limit=${limit}&country=${country}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return [];
    const json = (await res.json()) as { results?: ItunesResultItem[] };
    const items = Array.isArray(json.results) ? json.results : [];

    const tracks: MusicTrack[] = [];
    for (const item of items) {
      if (!item.previewUrl || !item.trackName) continue;
      tracks.push({
        id: `itunes_${item.trackId ?? Math.random().toString(36).slice(2, 8)}`,
        title: item.trackName,
        artist: item.artistName || "Unknown Artist",
        album: item.collectionName,
        coverUrl: item.artworkUrl100
          ? item.artworkUrl100.replace("100x100bb", "300x300bb")
          : undefined,
        audioUrl: item.previewUrl,
        durationSec: 30, // Apple iTunes preview streams are 30-second AAC clips
        isPreview: true,
        source: "itunes",
      });
    }
    return tracks;
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Searches music using the bot's configured ESP32-compatible Music Server first
 * (if configured in /admin), falling back to Apple iTunes Search API.
 */
export async function searchMusic(opts: SearchOptions): Promise<MusicTrack[]> {
  const query = opts.query.trim();
  if (!query) return [];

  if (opts.musicApiUrl?.trim()) {
    const customTracks = await searchCustomMusicServer(opts);
    if (customTracks.length > 0) {
      return customTracks;
    }
  }

  return searchItunes(opts);
}
