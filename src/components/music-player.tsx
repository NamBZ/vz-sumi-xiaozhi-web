"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Music, Pause, Play, X } from "lucide-react";
import type { BotId, MusicTrack } from "@/lib/xiaozhi-types";

interface MusicPlayerProps {
  track: MusicTrack;
  isPlaying: boolean;
  muted: boolean;
  volume: number;
  ducked: boolean;
  pausedForMic: boolean;
  botId: BotId;
  onPlayingChange: (playing: boolean) => void;
  onEnded?: () => void;
  onClose: () => void;
}

function formatSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const s = Math.floor(sec);
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${rem.toString().padStart(2, "0")}`;
}

export function MusicPlayer({
  track,
  isPlaying,
  muted,
  volume,
  ducked,
  pausedForMic,
  botId,
  onPlayingChange,
  onEnded,
  onClose,
}: MusicPlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const loadedUrlRef = useRef<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(track.durationSec || 0);
  const [playbackError, setPlaybackError] = useState<string | null>(null);

  // Apply volume, mute, and smart TTS ducking (18% while assistant speaks)
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const base = Math.max(0, Math.min(1, volume / 100));
    audio.muted = muted;
    audio.volume = ducked ? base * 0.18 : base;
  }, [muted, volume, ducked]);

  // Unified track loading & playback sync (StrictMode-safe: avoids redundant load() & ignores AbortError)
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    let cancelled = false;

    if (loadedUrlRef.current !== track.audioUrl) {
      loadedUrlRef.current = track.audioUrl;
      setCurrentTime(0);
      setDuration(track.durationSec || 0);
      setPlaybackError(null);
      audio.src = track.audioUrl;
    }

    if (!isPlaying || pausedForMic) {
      if (!audio.paused) {
        audio.pause();
      }
      return () => {
        cancelled = true;
      };
    }

    const playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === "function") {
      playPromise.catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        setPlaybackError(
          botId === "en"
            ? "Tap Play to start audio"
            : "Nhấn nút Phát để bắt đầu nghe nhạc"
        );
        onPlayingChange(false);
      });
    }

    return () => {
      cancelled = true;
    };
  }, [track.id, track.audioUrl, track.durationSec, isPlaying, pausedForMic, botId, onPlayingChange]);

  const activeLyric = useMemo(() => {
    if (!track.lyrics || track.lyrics.length === 0) return null;
    let current = track.lyrics[0].text;
    for (const line of track.lyrics) {
      if (line.timeSec <= currentTime + 0.15) {
        current = line.text;
      } else {
        break;
      }
    }
    return current;
  }, [track.lyrics, currentTime]);

  const handleSeek = (nextTime: number) => {
    const audio = audioRef.current;
    if (!audio || !Number.isFinite(nextTime)) return;
    audio.currentTime = nextTime;
    setCurrentTime(nextTime);
  };

  return (
    <div className="shrink-0 border-t border-amber-200/80 bg-gradient-to-r from-amber-50 via-yellow-50/70 to-amber-50 px-3 py-2.5 sm:px-4">
      <audio
        ref={audioRef}
        preload="auto"
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          if (Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) {
            setDuration(e.currentTarget.duration);
          }
        }}
        onEnded={() => {
          onPlayingChange(false);
          setCurrentTime(0);
          if (onEnded) {
            onEnded();
          } else {
            onClose();
          }
        }}
        onError={() => {
          setPlaybackError(
            botId === "en" ? "Could not play this audio stream." : "Không thể phát nguồn nhạc này."
          );
          onPlayingChange(false);
        }}
      />

      <div className="flex items-center gap-3">
        {/* Cover Art */}
        <div className="relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-amber-200/80 shadow-xs ring-1 ring-amber-300/70">
          {track.coverUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={track.coverUrl}
              alt={track.title}
              className="h-full w-full object-cover"
            />
          ) : (
            <Music className="h-5 w-5 text-amber-800" />
          )}
          {isPlaying && !pausedForMic ? (
            <span className="absolute right-1 bottom-1 h-2 w-2 animate-pulse rounded-full bg-emerald-400 ring-2 ring-white" />
          ) : null}
        </div>

        {/* Title, Artist & Progress */}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <p className="truncate text-xs font-bold text-slate-900">{track.title}</p>
            {track.isPreview ? (
              <span className="shrink-0 rounded bg-amber-200/80 px-1.5 py-0.2 font-mono text-[9px] font-semibold text-amber-900">
                30s
              </span>
            ) : null}
          </div>
          <p className="truncate text-[11px] text-slate-600">
            {playbackError ? (
              <span className="font-medium text-rose-600">{playbackError}</span>
            ) : activeLyric ? (
              <span className="font-medium text-amber-900">{activeLyric}</span>
            ) : (
              track.artist
            )}
          </p>

          <div className="mt-1 flex min-w-0 items-center gap-2">
            <span className="w-8 shrink-0 font-mono text-[10px] text-slate-500">
              {formatSec(currentTime)}
            </span>
            <input
              type="range"
              min={0}
              max={Math.max(1, duration)}
              step={0.1}
              value={Math.min(currentTime, Math.max(1, duration))}
              onChange={(e) => handleSeek(Number(e.target.value))}
              className="h-1 min-w-0 flex-1 cursor-pointer accent-amber-500"
              aria-label="Seek music"
            />
            <span className="w-8 shrink-0 text-right font-mono text-[10px] text-slate-500">
              {formatSec(duration)}
            </span>
          </div>
        </div>

        {/* Controls */}
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setPlaybackError(null);
              onPlayingChange(!isPlaying);
            }}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-amber-400 text-slate-950 shadow-xs transition hover:bg-amber-300"
            title={isPlaying ? "Pause" : "Play"}
          >
            {isPlaying && !pausedForMic ? (
              <Pause className="h-4 w-4 fill-current" />
            ) : (
              <Play className="h-4 w-4 translate-x-0.5 fill-current" />
            )}
          </button>

          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-full text-slate-500 transition hover:bg-amber-200/60 hover:text-slate-800"
            title="Stop & Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
