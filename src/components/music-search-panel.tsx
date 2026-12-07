"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Music, Pause, Play, Search, X } from "lucide-react";
import type { BotId, MusicTrack } from "@/lib/xiaozhi-types";

interface MusicSearchPanelProps {
  botId: BotId;
  initialQuery?: string;
  initialTracks?: MusicTrack[];
  activeTrackId?: string;
  isPlaying: boolean;
  onSelectTrack: (track: MusicTrack) => void;
  onTogglePlay: () => void;
  onClose: () => void;
}

const MUSIC_SUGGESTIONS: Record<BotId, string[]> = {
  vi: ["Sơn Tùng M-TP", "Đen Vâu", "Mỹ Tâm", "Lofi Chill"],
  en: ["Ed Sheeran", "Taylor Swift", "The Weeknd", "Lofi Beats"],
};

export function MusicSearchPanel({
  botId,
  initialQuery = "",
  initialTracks = [],
  activeTrackId,
  isPlaying,
  onSelectTrack,
  onTogglePlay,
  onClose,
}: MusicSearchPanelProps) {
  const [query, setQuery] = useState(initialQuery);
  const [tracks, setTracks] = useState<MusicTrack[]>(initialTracks);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(initialTracks.length > 0);

  useEffect(() => {
    if (initialQuery) setQuery(initialQuery);
    if (initialTracks.length > 0) {
      setTracks(initialTracks);
      setSearched(true);
    }
  }, [initialQuery, initialTracks]);

  const runSearch = useCallback(
    async (rawQuery: string) => {
      const q = rawQuery.trim();
      if (!q) return;
      setLoading(true);
      setSearched(true);
      try {
        const res = await fetch(
          `/api/music/search?q=${encodeURIComponent(q)}&botId=${encodeURIComponent(botId)}`
        );
        const data = (await res.json()) as { tracks?: MusicTrack[] };
        setTracks(Array.isArray(data.tracks) ? data.tracks : []);
      } catch {
        setTracks([]);
      } finally {
        setLoading(false);
      }
    },
    [botId]
  );

  const isEn = botId === "en";

  return (
    <div className="shrink-0 border-b border-amber-200/80 bg-white/95 px-4 py-3 shadow-xs backdrop-blur-xs">
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
          <Music className="h-3.5 w-3.5 text-amber-500" />
          <span>{isEn ? "Search & Play Music" : "Tìm & Phát Nhạc"}</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-full p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
          aria-label="Close music search"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void runSearch(query);
        }}
        className="flex items-center gap-2"
      >
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              isEn
                ? "Song title or artist name..."
                : "Nhập tên bài hát hoặc ca sĩ..."
            }
            className="h-9 w-full rounded-full border border-slate-200 bg-slate-50 pr-3 pl-8 text-xs text-slate-900 placeholder-slate-400 outline-none focus:border-amber-400 focus:bg-white focus:ring-2 focus:ring-amber-300/30"
          />
        </div>
        <button
          type="submit"
          disabled={loading || !query.trim()}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-amber-400 px-3.5 text-xs font-bold text-slate-950 transition hover:bg-amber-300 disabled:opacity-50"
        >
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
          {isEn ? "Search" : "Tìm"}
        </button>
      </form>

      {/* Quick Chips */}
      <div className="mt-2 flex flex-wrap gap-1.5">
        {MUSIC_SUGGESTIONS[botId].map((tag) => (
          <button
            key={tag}
            type="button"
            onClick={() => {
              setQuery(tag);
              void runSearch(tag);
            }}
            className="rounded-full border border-amber-200 bg-amber-50/70 px-2.5 py-0.5 text-[11px] font-medium text-amber-900 transition hover:bg-amber-100"
          >
            {tag}
          </button>
        ))}
      </div>

      {/* Results */}
      {searched ? (
        <div className="mt-2.5 max-h-56 space-y-1.5 overflow-y-auto pr-0.5">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-6 text-xs text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin text-amber-500" />
              <span>{isEn ? "Searching tracks..." : "Đang tìm bài hát..."}</span>
            </div>
          ) : tracks.length === 0 ? (
            <p className="py-5 text-center text-xs text-slate-400">
              {isEn ? "No playable songs found." : "Không tìm thấy bài hát phù hợp."}
            </p>
          ) : (
            tracks.map((track) => {
              const isCurrent = track.id === activeTrackId;
              const isCurrentPlaying = isCurrent && isPlaying;
              return (
                <button
                  key={track.id}
                  type="button"
                  onClick={() => {
                    if (isCurrent) {
                      onTogglePlay();
                    } else {
                      onSelectTrack(track);
                    }
                  }}
                  className={`flex w-full items-center gap-2.5 rounded-xl border p-2 text-left transition ${
                    isCurrent
                      ? "border-amber-300 bg-amber-50/90"
                      : "border-slate-100 bg-slate-50/60 hover:border-amber-200 hover:bg-amber-50/40"
                  }`}
                >
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-amber-100">
                    {track.coverUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={track.coverUrl}
                        alt={track.title}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <Music className="h-4 w-4 text-amber-700" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <p className="truncate text-xs font-bold text-slate-900">
                        {track.title}
                      </p>
                      {track.isPreview ? (
                        <span className="shrink-0 rounded bg-slate-200/80 px-1 py-0.2 font-mono text-[9px] text-slate-600">
                          30s
                        </span>
                      ) : (
                        <span className="shrink-0 rounded bg-emerald-100 px-1 py-0.2 font-mono text-[9px] text-emerald-700">
                          Full
                        </span>
                      )}
                    </div>
                    <p className="truncate text-[11px] text-slate-500">
                      {track.artist}
                      {track.album ? ` · ${track.album}` : ""}
                    </p>
                  </div>

                  <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
                      isCurrentPlaying
                        ? "bg-amber-400 text-slate-950"
                        : "bg-white text-slate-700 ring-1 ring-slate-200"
                    }`}
                  >
                    {isCurrentPlaying ? (
                      <Pause className="h-3.5 w-3.5 fill-current" />
                    ) : (
                      <Play className="h-3.5 w-3.5 translate-x-0.5 fill-current" />
                    )}
                  </span>
                </button>
              );
            })
          )}
        </div>
      ) : null}
    </div>
  );
}
