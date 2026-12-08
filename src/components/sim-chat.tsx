"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Loader2,
  Mic,
  MicOff,
  Music,
  Pause,
  Play,
  RotateCcw,
  Send,
  Share2,
  Square,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { MusicPlayer } from "@/components/music-player";
import { MusicSearchPanel } from "@/components/music-search-panel";
import { PwaInstallButton } from "@/components/pwa-install-button";
import { ShareChatModal } from "@/components/share-chat-modal";
import { FlagIcon, MascotSvg } from "@/components/svg-icons";
import { useXiaozhiChat } from "@/hooks/use-xiaozhi-chat";
import { getEmotionMeta } from "@/lib/emotions";
import {
  DEFAULT_MAX_TEXT_LENGTH,
  type BotId,
  type ChatMessage,
  type MusicTrack,
  type PublicBotInfo,
} from "@/lib/xiaozhi-types";

interface SimChatProps {
  bots: PublicBotInfo[];
  initialConnectionIds?: Partial<Record<BotId, string>>;
  siteName?: string;
  siteUrl?: string;
}

const PTT_HOLD_THRESHOLD_MS = 320;

interface UiCopy {
  shortLabel: string;
  placeholder: string;
  unconfigured: string;
  online: string;
  ready: string;
  connecting: string;
  listening: string;
  speaking: string;
  error: string;
  recordingHint: string;
  waitingVoiceHint: string;
  pttHoldingHint: string;
  micTitle: string;
  shareTitle: string;
  limitReachedHint: string;
  clearTitle: string;
  muteTitle: string;
  unmuteTitle: string;
  musicTitle: string;
  stopLabel: string;
  suggestions: string[];
}

const UI_COPY: Record<BotId, UiCopy> = {
  vi: {
    shortLabel: "VI",
    placeholder: "Nhắn gì đó cho mình đi...",
    unconfigured: "Bot Tiếng Việt chưa sẵn sàng. Quản trị viên cần cấu hình kết nối.",
    online: "Đang hoạt động",
    ready: "Sẵn sàng trò chuyện",
    connecting: "Đang kết nối...",
    listening: "Đang nghe bạn nói...",
    speaking: "Đang trả lời...",
    error: "Mất kết nối",
    recordingHint: "Đang gửi giọng nói — nói xong sẽ tự ngắt",
    waitingVoiceHint: "Đang chờ giọng nói... (lọc nhiễu nền đang bật)",
    pttHoldingHint: "Nhấn giữ để nói — thả tay để gửi ngay",
    micTitle: "Chạm: nói tự động · Nhấn giữ: nhấn giữ để nói",
    shareTitle: "Chụp & chia sẻ đoạn chat",
    limitReachedHint: "Đã đạt giới hạn ký tự — vui lòng dùng Voice để gửi văn bản dài",
    clearTitle: "Làm mới cuộc trò chuyện",
    muteTitle: "Tắt âm thanh",
    unmuteTitle: "Bật âm thanh",
    musicTitle: "Tìm & phát nhạc",
    stopLabel: "Dừng",
    suggestions: [
      "Chào bạn nha!",
      "Kể chuyện cười",
      "Bạn khỏe không?",
    ],
  },
  en: {
    shortLabel: "EN",
    placeholder: "Say something...",
    unconfigured: "English bot is not configured yet. Please set it up.",
    online: "Online",
    ready: "Ready to chat",
    connecting: "Connecting...",
    listening: "Listening...",
    speaking: "Replying...",
    error: "Disconnected",
    recordingHint: "Sending voice — auto-sends when you pause",
    waitingVoiceHint: "Waiting for voice... (noise gate active)",
    pttHoldingHint: "Hold to talk — release to send",
    micTitle: "Tap: auto VAD · Hold: push to talk",
    shareTitle: "Share chat card",
    limitReachedHint: "Character limit reached — please use Voice for longer messages",
    clearTitle: "New conversation",
    muteTitle: "Mute audio",
    unmuteTitle: "Unmute audio",
    musicTitle: "Search & play music",
    stopLabel: "Stop",
    suggestions: [
      "Hey there!",
      "Tell me a joke",
      "How are you?",
    ],
  },
};

function formatTime(ts: number, botId: BotId): string {
  return new Date(ts).toLocaleTimeString(botId === "en" ? "en-US" : "vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

const ChatBubble = memo(function ChatBubble({
  message,
  emotionKey,
  botId,
  activeTrackId,
  isMusicPlaying,
  onPlayTrack,
}: {
  message: ChatMessage;
  emotionKey: string;
  botId: BotId;
  activeTrackId?: string;
  isMusicPlaying: boolean;
  onPlayTrack: (track: MusicTrack) => void;
}) {
  if (message.role === "system") {
    return (
      <div className="flex justify-center py-1">
        <span className="rounded-full bg-amber-100/80 px-3 py-1 text-[11px] font-medium text-amber-900">
          {message.content}
        </span>
      </div>
    );
  }

  if (message.source === "music" && message.track) {
    const track = message.track;
    const isCurrent = track.id === activeTrackId && isMusicPlaying;
    return (
      <div className="flex w-full min-w-0 items-end gap-2">
        <div className="mb-4 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white shadow-xs ring-2 ring-amber-200">
          <MascotSvg emotion="happy" className="h-7 w-7" />
        </div>
        <div className="flex min-w-0 max-w-[calc(100%-2.75rem)] flex-1 flex-col items-start gap-1 sm:max-w-[78%]">
          <button
            type="button"
            onClick={() => onPlayTrack(track)}
            className="flex w-full max-w-full min-w-0 items-center gap-3 overflow-hidden rounded-2xl rounded-tl-sm border border-amber-200 bg-gradient-to-r from-amber-100/90 to-yellow-50 px-3 py-2.5 text-left shadow-xs transition hover:border-amber-300"
          >
            <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-amber-200">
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
            </div>
            <div className="min-w-0 flex-1 overflow-hidden">
              <p className="truncate text-sm font-bold text-slate-900">{track.title}</p>
              <p className="truncate text-xs text-slate-600">{track.artist}</p>
            </div>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-400 text-slate-950 shadow-xs">
              {isCurrent ? (
                <Pause className="h-4 w-4 fill-current" />
              ) : (
                <Play className="h-4 w-4 translate-x-0.5 fill-current" />
              )}
            </span>
          </button>
          <span className="px-1 text-[10px] text-slate-400">
            {formatTime(message.timestamp, botId)}
          </span>
        </div>
      </div>
    );
  }

  const isUser = message.role === "user";

  if (isUser) {
    return (
      <div className="flex min-w-0 justify-end">
        <div className="flex min-w-0 max-w-[80%] flex-col items-end gap-1 sm:max-w-[75%]">
          <div className="max-w-full rounded-2xl rounded-tr-sm bg-sky-500 px-4 py-2.5 text-[15px] leading-relaxed text-white shadow-xs">
            <p className="whitespace-pre-wrap break-words">{message.content}</p>
          </div>
          <span className="flex items-center gap-1 px-1 text-[10px] text-slate-400">
            {message.source === "voice" ? <Mic className="h-2.5 w-2.5" /> : null}
            {formatTime(message.timestamp, botId)}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 items-end gap-2">
      <div className="mb-4 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white shadow-xs ring-2 ring-amber-200">
        <MascotSvg emotion={emotionKey} className="h-7 w-7" />
      </div>
      <div className="flex min-w-0 max-w-[80%] flex-col items-start gap-1 sm:max-w-[75%]">
        <div className="max-w-full rounded-2xl rounded-tl-sm bg-amber-100/95 px-4 py-2.5 text-[15px] leading-relaxed text-slate-900 shadow-xs ring-1 ring-amber-200/70">
          <p className="whitespace-pre-wrap break-words">{message.content}</p>
          {message.streaming ? (
            <span className="mt-1.5 inline-flex items-center gap-1">
              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-amber-500 [animation-delay:-0.2s]" />
              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-amber-500 [animation-delay:-0.1s]" />
              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-amber-500" />
            </span>
          ) : null}
        </div>
        <span className="px-1 text-[10px] text-slate-400">
          {formatTime(message.timestamp, botId)}
        </span>
      </div>
    </div>
  );
});

export function SimChat({
  bots,
  initialConnectionIds,
  siteName = "Sumi Chat",
  siteUrl = "https://sim.vuiz.net",
}: SimChatProps) {
  const defaultBotId = useMemo<BotId>(() => {
    const firstAvailable = bots.find((b) => b.available);
    return firstAvailable ? firstAvailable.id : bots[0]?.id ?? "vi";
  }, [bots]);

  const [selectedBotId, setSelectedBotId] = useState<BotId>(defaultBotId);
  const [inputText, setInputText] = useState("");
  const [showMusicSearch, setShowMusicSearch] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [isHoldingPtt, setIsHoldingPtt] = useState(false);
  const [musicSearchSeed, setMusicSearchSeed] = useState<{
    query: string;
    tracks: MusicTrack[];
  }>({ query: "", tracks: [] });
  const [currentTrack, setCurrentTrack] = useState<MusicTrack | null>(null);
  const [musicPlaying, setMusicPlaying] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  const activeBot = useMemo(
    () => bots.find((b) => b.id === selectedBotId) ?? bots[0],
    [bots, selectedBotId]
  );

  const copy = UI_COPY[selectedBotId];
  const maxTextLength = activeBot?.maxTextLength ?? DEFAULT_MAX_TEXT_LENGTH;
  const atLimit = inputText.length >= maxTextLength;
  const chat = useXiaozhiChat(
    selectedBotId,
    Boolean(activeBot?.available),
    "auto",
    {
      onMusicPlay: (track) => {
        setCurrentTrack(track);
        setMusicPlaying(true);
      },
      onMusicResults: (query, tracks) => {
        setMusicSearchSeed({ query, tracks });
        setShowMusicSearch(true);
      },
      onMusicControl: (action) => {
        if (action === "pause") {
          setMusicPlaying(false);
        } else if (action === "resume") {
          setMusicPlaying(true);
        } else if (action === "stop") {
          setMusicPlaying(false);
          setCurrentTrack(null);
          setShowMusicSearch(false);
        }
      },
    },
    initialConnectionIds
  );

  const shellRef = useRef<HTMLDivElement | null>(null);
  const chatMainRef = useRef<HTMLElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const baseViewportHeightRef = useRef(0);
  const wasKeyboardOpenRef = useRef(false);

  const scrollChatToBottom = useCallback((behavior: ScrollBehavior = "smooth") => {
    const el = chatMainRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
  }, []);

  useEffect(() => {
    const param = new URLSearchParams(window.location.search).get("bot");
    if (param === "vi" || param === "en") {
      setSelectedBotId(param);
    }
  }, []);

  // Keep mobile chat locked to the exact visual viewport so there is no gap below the
  // composer and the header never scrolls off-screen when the virtual keyboard opens.
  useEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;

    const vv = window.visualViewport;
    let rafId: number | null = null;
    let focusTimers: ReturnType<typeof setTimeout>[] = [];

    const clearFocusTimers = () => {
      for (const t of focusTimers) clearTimeout(t);
      focusTimers = [];
    };

    const resetBodyLock = () => {
      document.documentElement.style.overflow = "";
      document.body.style.overflow = "";
      document.documentElement.style.overscrollBehaviorY = "";
      document.body.style.overscrollBehaviorY = "";
    };

    const syncViewport = () => {
      rafId = null;
      const isMobile = window.innerWidth < 640;

      if (!isMobile) {
        shell.style.top = "";
        shell.style.height = "";
        resetBodyLock();
        if (wasKeyboardOpenRef.current) {
          wasKeyboardOpenRef.current = false;
          setKeyboardOpen(false);
        }
        return;
      }

      document.documentElement.style.overflow = "hidden";
      document.body.style.overflow = "hidden";
      document.documentElement.style.overscrollBehaviorY = "none";
      document.body.style.overscrollBehaviorY = "none";

      const visibleHeight = Math.round(vv ? vv.height : window.innerHeight);
      const offsetTop = Math.max(0, Math.round(vv ? vv.offsetTop : 0));
      const activeTag = document.activeElement?.tagName;
      const isInputFocused = activeTag === "INPUT" || activeTag === "TEXTAREA";

      if (!isInputFocused && visibleHeight > baseViewportHeightRef.current) {
        baseViewportHeightRef.current = visibleHeight;
      } else if (baseViewportHeightRef.current === 0) {
        baseViewportHeightRef.current = Math.max(window.innerHeight, visibleHeight);
      }

      const layoutDiff = window.innerHeight - visibleHeight;
      const baselineDiff = baseViewportHeightRef.current - visibleHeight;
      const nextKeyboardOpen =
        layoutDiff > 120 || (isInputFocused && baselineDiff > 120);

      shell.style.top = `${offsetTop}px`;
      shell.style.height = `${visibleHeight}px`;

      if (nextKeyboardOpen !== wasKeyboardOpenRef.current) {
        wasKeyboardOpenRef.current = nextKeyboardOpen;
        setKeyboardOpen(nextKeyboardOpen);
        if (nextKeyboardOpen) {
          requestAnimationFrame(() => scrollChatToBottom("auto"));
        } else if (window.scrollY !== 0) {
          window.scrollTo(0, 0);
        }
      }
    };

    const scheduleSync = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(syncViewport);
    };

    const handleOrientationChange = () => {
      baseViewportHeightRef.current = 0;
      clearFocusTimers();
      scheduleSync();
      focusTimers.push(setTimeout(scheduleSync, 200));
    };

    const handleFocusIn = () => {
      clearFocusTimers();
      scheduleSync();
      focusTimers.push(setTimeout(scheduleSync, 80));
      focusTimers.push(setTimeout(scheduleSync, 280));
    };

    const handleFocusOut = () => {
      clearFocusTimers();
      scheduleSync();
      focusTimers.push(
        setTimeout(() => {
          if (window.innerWidth < 640 && window.scrollY !== 0) {
            window.scrollTo(0, 0);
          }
          scheduleSync();
        }, 120)
      );
      focusTimers.push(setTimeout(scheduleSync, 320));
    };

    syncViewport();
    vv?.addEventListener("resize", scheduleSync);
    vv?.addEventListener("scroll", scheduleSync);
    window.addEventListener("resize", scheduleSync);
    window.addEventListener("orientationchange", handleOrientationChange);
    window.addEventListener("focusin", handleFocusIn);
    window.addEventListener("focusout", handleFocusOut);

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      clearFocusTimers();
      vv?.removeEventListener("resize", scheduleSync);
      vv?.removeEventListener("scroll", scheduleSync);
      window.removeEventListener("resize", scheduleSync);
      window.removeEventListener("orientationchange", handleOrientationChange);
      window.removeEventListener("focusin", handleFocusIn);
      window.removeEventListener("focusout", handleFocusOut);
      shell.style.top = "";
      shell.style.height = "";
      resetBodyLock();
    };
  }, [scrollChatToBottom]);

  useEffect(() => {
    setInputText((prev) => (prev.length > maxTextLength ? prev.slice(0, maxTextLength) : prev));
  }, [maxTextLength, selectedBotId]);

  useEffect(() => {
    scrollChatToBottom("smooth");
  }, [chat.messages, selectedBotId, scrollChatToBottom]);

  const handleSend = async (textOverride?: string) => {
    const text = (textOverride ?? inputText).trim().slice(0, maxTextLength);
    if (!text || !activeBot?.available) return;
    if (!textOverride) setInputText("");
    await chat.sendTextMessage(text);
    if (!textOverride) {
      inputRef.current?.focus({ preventScroll: true });
    }
  };

  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pointerActiveRef = useRef(false);
  const pttTriggeredRef = useRef(false);

  const clearHoldTimer = useCallback(() => {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearHoldTimer(), [clearHoldTimer]);

  const handleMicPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!activeBot?.available) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;

    // If currently listening in auto VAD mode, tapping the mic immediately stops it.
    if (
      (chat.isRecording || chat.deviceState === "listening") &&
      chat.activeListeningMode !== "manual"
    ) {
      clearHoldTimer();
      pointerActiveRef.current = false;
      pttTriggeredRef.current = false;
      chat.stopVoiceListening();
      return;
    }

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if synthetic event has no active pointer
    }

    clearHoldTimer();
    pointerActiveRef.current = true;
    pttTriggeredRef.current = false;

    holdTimerRef.current = setTimeout(() => {
      holdTimerRef.current = null;
      if (!pointerActiveRef.current) return;
      pttTriggeredRef.current = true;
      setIsHoldingPtt(true);
      if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
        navigator.vibrate(15);
      }
      void chat.startVoiceListening("manual");
    }, PTT_HOLD_THRESHOLD_MS);
  };

  const handleMicPointerEnd = (cancelled = false) => {
    clearHoldTimer();
    if (!pointerActiveRef.current) return;
    pointerActiveRef.current = false;

    if (pttTriggeredRef.current) {
      pttTriggeredRef.current = false;
      setIsHoldingPtt(false);
      chat.stopVoiceListening();
    } else if (!cancelled) {
      void chat.startVoiceListening("auto");
    }
  };

  const handleMicKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (!activeBot?.available) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (chat.isRecording || chat.deviceState === "listening") {
        chat.stopVoiceListening();
      } else {
        void chat.startVoiceListening("auto");
      }
    }
  };

  const canShareChat = useMemo(
    () => chat.messages.some((m) => m.role !== "system" && !m.streaming),
    [chat.messages]
  );

  const emotionMeta = getEmotionMeta(chat.emotion);

  const statusText = !activeBot?.available
    ? copy.error
    : chat.deviceState === "listening"
    ? copy.listening
    : chat.deviceState === "speaking"
    ? copy.speaking
    : chat.connectionStatus === "connecting"
    ? copy.connecting
    : chat.connectionStatus === "connected"
    ? copy.online
    : copy.ready;

  const statusDotClass = !activeBot?.available
    ? "bg-slate-400"
    : chat.deviceState === "listening"
    ? "bg-rose-500 animate-pulse"
    : chat.deviceState === "speaking"
    ? "bg-sky-500 animate-pulse"
    : chat.connectionStatus === "connecting"
    ? "bg-amber-600 animate-pulse"
    : "bg-emerald-500";

  return (
    <div
      ref={shellRef}
      className="fixed inset-x-0 top-0 flex h-[100dvh] w-full items-center justify-center overflow-hidden bg-gradient-to-b from-amber-100/70 via-amber-50/40 to-white sm:static sm:inset-auto sm:h-auto sm:min-h-[100dvh] sm:overflow-visible sm:p-4"
    >
      <div className="flex h-full w-full flex-col overflow-hidden bg-[#fffdf7] sm:h-[min(860px,calc(100dvh-2rem))] sm:max-w-xl sm:rounded-3xl sm:border sm:border-amber-200/80 sm:shadow-2xl sm:shadow-amber-900/10">
        {/* Cheerful SimSimi-style Header */}
        <header className="flex shrink-0 items-center justify-between gap-2 bg-gradient-to-r from-amber-400 via-yellow-400 to-amber-300 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 text-slate-900 shadow-xs">
          <div className="flex min-w-0 items-center gap-3">
            <div className="relative flex h-11 w-11 shrink-0 items-center justify-center">
              {chat.deviceState === "listening" || chat.deviceState === "speaking" ? (
                <span
                  className={`animate-pulse-ring absolute inset-0 rounded-full border-2 ${
                    chat.deviceState === "listening" ? "border-rose-500" : "border-white"
                  }`}
                />
              ) : null}
              <div
                className="relative flex h-11 w-11 items-center justify-center rounded-full bg-white shadow-sm ring-2 ring-amber-200"
                title={emotionMeta.label}
              >
                <MascotSvg emotion={emotionMeta.key} className="h-9 w-9" />
              </div>
              <span
                className={`absolute right-0 bottom-0 h-3 w-3 rounded-full ring-2 ring-amber-300 ${statusDotClass}`}
              />
            </div>

            <div className="min-w-0">
              <h1 className="truncate text-base font-extrabold tracking-tight text-slate-950">
                {activeBot?.displayName || "Sumi"}
              </h1>
              <p className="truncate text-xs font-medium text-amber-950/75">
                {statusText}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {/* 2-Bot Language Switcher (VI / EN) */}
            <div
              className="inline-flex rounded-full bg-amber-950/10 p-0.5 backdrop-blur-xs"
              role="tablist"
              aria-label="Chọn ngôn ngữ bot"
            >
              {bots.map((b) => {
                const isSelected = b.id === selectedBotId;
                const itemCopy = UI_COPY[b.id];
                return (
                  <button
                    key={b.id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    onClick={() => setSelectedBotId(b.id)}
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold transition ${
                      isSelected
                        ? "bg-white text-slate-950 shadow-xs"
                        : "text-amber-950/75 hover:text-slate-950"
                    }`}
                  >
                    <FlagIcon botId={b.id} className="h-3 w-4" />
                    <span>{itemCopy.shortLabel}</span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setShowMusicSearch((v) => !v)}
              title={copy.musicTitle}
              className={`relative flex h-8 w-8 items-center justify-center rounded-full transition ${
                showMusicSearch
                  ? "bg-slate-900 text-amber-300"
                  : "bg-white/60 text-slate-800 hover:bg-white"
              }`}
            >
              <Music className="h-4 w-4" />
              {musicPlaying ? (
                <span className="absolute top-0.5 right-0.5 h-2 w-2 animate-pulse rounded-full bg-emerald-500 ring-1 ring-white" />
              ) : null}
            </button>

            <button
              type="button"
              onClick={chat.toggleMute}
              title={chat.muted ? copy.unmuteTitle : copy.muteTitle}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-white/60 text-slate-800 transition hover:bg-white"
            >
              {chat.muted ? (
                <VolumeX className="h-4 w-4 text-rose-600" />
              ) : (
                <Volume2 className="h-4 w-4" />
              )}
            </button>

            <PwaInstallButton botId={selectedBotId} />

            {canShareChat ? (
              <button
                type="button"
                onClick={() => setShowShareModal(true)}
                title={copy.shareTitle}
                aria-label={copy.shareTitle}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-white/60 text-slate-800 transition hover:bg-white"
              >
                <Share2 className="h-4 w-4" />
              </button>
            ) : null}

            <button
              type="button"
              onClick={chat.clearMessages}
              title={copy.clearTitle}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-white/60 text-slate-800 transition hover:bg-white"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Music Search Drawer */}
        {showMusicSearch ? (
          <MusicSearchPanel
            botId={selectedBotId}
            initialQuery={musicSearchSeed.query}
            initialTracks={musicSearchSeed.tracks}
            activeTrackId={currentTrack?.id}
            isPlaying={musicPlaying}
            onSelectTrack={(track) => {
              if (chat.isRecording) {
                chat.stopVoiceListening();
              }
              setCurrentTrack(track);
              setMusicPlaying(true);
            }}
            onTogglePlay={() => setMusicPlaying((p) => !p)}
            onClose={() => setShowMusicSearch(false)}
          />
        ) : null}

        {/* Error Notice */}
        {chat.errorBanner ? (
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-rose-200 bg-rose-50 px-4 py-2 text-xs font-medium text-rose-700">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{chat.errorBanner}</span>
            </div>
            <button
              type="button"
              onClick={chat.dismissError}
              className="rounded-full p-0.5 hover:bg-rose-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : null}

        {/* Chat Stream */}
        <main
          ref={chatMainRef}
          className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-y-contain px-4 py-4"
        >
          <div className="flex flex-col gap-3">
            {/* Bot Greeting Bubble (SimSimi style) */}
            {activeBot?.greeting ? (
              <div className="flex items-end gap-2">
                <div className="mb-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white shadow-xs ring-2 ring-amber-200">
                  <MascotSvg emotion="happy" className="h-7 w-7" />
                </div>
                <div className="max-w-[82%] rounded-2xl rounded-tl-sm bg-amber-100/95 px-4 py-2.5 text-[15px] leading-relaxed text-slate-900 shadow-xs ring-1 ring-amber-200/70">
                  {activeBot.greeting}
                </div>
              </div>
            ) : null}

            {/* Unconfigured Bot Notice */}
            {!activeBot?.available ? (
              <div className="mx-auto my-4 max-w-sm rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-center text-xs font-medium text-amber-900">
                {copy.unconfigured}
              </div>
            ) : null}

            {/* Quick Suggestion Chips (only before first message) */}
            {activeBot?.available && chat.messages.length === 0 ? (
              <div className="ml-10 flex flex-wrap gap-1.5 pt-1">
                {copy.suggestions.map((text) => (
                  <button
                    key={text}
                    type="button"
                    onClick={() => void handleSend(text)}
                    className="rounded-full border border-amber-300/80 bg-white px-3 py-1.5 text-xs font-medium text-amber-950 shadow-2xs transition hover:border-amber-400 hover:bg-amber-50"
                  >
                    {text}
                  </button>
                ))}
              </div>
            ) : null}

            {/* Conversation Messages */}
            {chat.messages.map((msg) => (
              <ChatBubble
                key={msg.id}
                message={msg}
                emotionKey={emotionMeta.key}
                botId={selectedBotId}
                activeTrackId={currentTrack?.id}
                isMusicPlaying={musicPlaying}
                onPlayTrack={(track) => {
                  if (currentTrack?.id === track.id) {
                    setMusicPlaying((p) => !p);
                  } else {
                    if (chat.isRecording) {
                      chat.stopVoiceListening();
                    }
                    setCurrentTrack(track);
                    setMusicPlaying(true);
                  }
                }}
              />
            ))}

            {/* Connecting Indicator */}
            {chat.connectionStatus === "connecting" ? (
              <div className="flex items-center gap-2 pl-10 text-xs text-slate-400">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-500" />
                <span>{copy.connecting}</span>
              </div>
            ) : null}
          </div>
        </main>

        {/* Mini Music Player Bar */}
        {currentTrack ? (
          <MusicPlayer
            track={currentTrack}
            isPlaying={musicPlaying}
            muted={chat.muted}
            volume={chat.volume}
            ducked={chat.deviceState === "speaking"}
            pausedForMic={chat.isRecording}
            botId={selectedBotId}
            onPlayingChange={setMusicPlaying}
            onEnded={() => {
              setMusicPlaying(false);
              setCurrentTrack(null);
              setShowMusicSearch(false);
            }}
            onClose={() => {
              setMusicPlaying(false);
              setCurrentTrack(null);
            }}
          />
        ) : null}

        {/* Sticky Bottom Input Composer */}
        <footer
          className={`shrink-0 border-t border-amber-200/70 bg-white px-3 pt-2.5 sm:px-4 sm:pt-3 ${
            keyboardOpen ? "pb-2.5" : "pb-[max(0.75rem,env(safe-area-inset-bottom))]"
          }`}
        >
          {chat.isRecording || isHoldingPtt ? (
            <div
              className={`mb-2 flex items-center justify-between gap-3 rounded-xl px-3 py-1.5 text-xs font-medium ring-1 transition ${
                isHoldingPtt || chat.activeListeningMode === "manual" || chat.isSpeechActive
                  ? "bg-rose-50 text-rose-700 ring-rose-200"
                  : "bg-amber-50 text-amber-900 ring-amber-200"
              }`}
            >
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className={`h-2 w-2 shrink-0 animate-pulse rounded-full ${
                    isHoldingPtt || chat.activeListeningMode === "manual" || chat.isSpeechActive
                      ? "bg-rose-500"
                      : "bg-amber-500"
                  }`}
                />
                <span className="truncate">
                  {isHoldingPtt || chat.activeListeningMode === "manual"
                    ? copy.pttHoldingHint
                    : chat.isSpeechActive
                    ? copy.recordingHint
                    : copy.waitingVoiceHint}
                </span>
              </div>
              <div
                className={`h-2 w-20 shrink-0 overflow-hidden rounded-full ${
                  isHoldingPtt || chat.activeListeningMode === "manual" || chat.isSpeechActive
                    ? "bg-rose-200"
                    : "bg-amber-200"
                }`}
              >
                <div
                  className={`h-full rounded-full transition-[width] duration-75 ${
                    isHoldingPtt || chat.activeListeningMode === "manual" || chat.isSpeechActive
                      ? "bg-rose-500"
                      : "bg-amber-500"
                  }`}
                  style={{ width: `${Math.max(8, Math.round(chat.micLevel * 100))}%` }}
                />
              </div>
            </div>
          ) : null}

          {atLimit && !chat.isRecording && !isHoldingPtt ? (
            <p className="mb-2 px-1 text-[11px] font-medium text-amber-700">
              {copy.limitReachedHint}
            </p>
          ) : null}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSend();
            }}
            className="flex items-center gap-2"
          >
            {/* Unified Single Mic Button: Short Tap = Auto VAD, Hold = Push-to-Talk */}
            <button
              type="button"
              disabled={!activeBot?.available}
              onPointerDown={handleMicPointerDown}
              onPointerUp={() => handleMicPointerEnd(false)}
              onPointerCancel={() => handleMicPointerEnd(true)}
              onContextMenu={(e) => e.preventDefault()}
              onKeyDown={handleMicKeyDown}
              title={chat.isRecording ? copy.stopLabel : copy.micTitle}
              aria-label={chat.isRecording ? copy.stopLabel : copy.micTitle}
              className={`flex h-11 w-11 shrink-0 select-none touch-none items-center justify-center rounded-full transition disabled:cursor-not-allowed disabled:opacity-40 ${
                isHoldingPtt || chat.activeListeningMode === "manual"
                  ? "scale-110 bg-rose-600 text-white shadow-lg shadow-rose-500/40 ring-4 ring-rose-300/70"
                  : chat.isRecording
                  ? "bg-rose-500 text-white shadow-md shadow-rose-500/30 hover:bg-rose-600"
                  : "bg-amber-100 text-amber-900 hover:bg-amber-200 active:scale-95"
              }`}
            >
              {chat.isRecording && chat.activeListeningMode !== "manual" && !isHoldingPtt ? (
                <MicOff className="h-5 w-5" />
              ) : (
                <Mic className="h-5 w-5" />
              )}
            </button>

            {/* Abort / Stop Button while Speaking */}
            {chat.deviceState === "speaking" ? (
              <button
                type="button"
                onClick={chat.abort}
                title={copy.stopLabel}
                className="flex h-11 shrink-0 items-center gap-1 rounded-full bg-rose-100 px-3 text-xs font-bold text-rose-700 transition hover:bg-rose-200"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                <span>{copy.stopLabel}</span>
              </button>
            ) : null}

            {/* Text Input with XiaoZhi Length Limit */}
            <div className="relative min-w-0 flex-1">
              <input
                ref={inputRef}
                type="text"
                value={inputText}
                maxLength={maxTextLength}
                disabled={!activeBot?.available}
                onChange={(e) => setInputText(e.target.value.slice(0, maxTextLength))}
                placeholder={copy.placeholder}
                autoComplete="off"
                className={`h-11 w-full rounded-full border bg-slate-50 pr-14 pl-4 text-base text-slate-900 placeholder-slate-400 outline-none transition focus:bg-white focus:ring-2 disabled:cursor-not-allowed disabled:opacity-60 sm:text-[15px] ${
                  atLimit
                    ? "border-amber-400 focus:border-amber-500 focus:ring-amber-300/40"
                    : "border-slate-200 focus:border-amber-400 focus:ring-amber-300/40"
                }`}
              />
              <span
                className={`pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 font-mono text-[11px] font-medium ${
                  atLimit ? "text-amber-700" : "text-slate-400"
                }`}
              >
                {inputText.length}/{maxTextLength}
              </span>
            </div>

            {/* Send Button */}
            <button
              type="submit"
              disabled={!activeBot?.available || !inputText.trim()}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-amber-400 text-slate-950 shadow-sm shadow-amber-400/30 transition hover:bg-amber-300 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
              aria-label="Send"
            >
              <Send className="h-4.5 w-4.5" />
            </button>
          </form>
        </footer>
      </div>

      {/* Share Chat Card Modal */}
      {showShareModal ? (
        <ShareChatModal
          botId={selectedBotId}
          botName={activeBot?.displayName || "Sumi"}
          siteName={siteName}
          siteUrl={siteUrl}
          messages={chat.messages}
          onClose={() => setShowShareModal(false)}
        />
      ) : null}
    </div>
  );
}
