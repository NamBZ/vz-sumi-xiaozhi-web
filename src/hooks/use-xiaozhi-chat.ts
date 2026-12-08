"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { StreamingPcmPlayer } from "@/lib/audio-player";
import { MicrophonePcmRecorder } from "@/lib/audio-recorder";
import { VoiceActivityGate } from "@/lib/voice-activity-gate";
import type {
  BotId,
  BridgeToClientMessage,
  ChatMessage,
  ClientToBridgeMessage,
  DeviceState,
  ListeningMode,
  MusicControlAction,
  MusicTrack,
} from "@/lib/xiaozhi-types";

export interface XiaozhiMusicCallbacks {
  onMusicPlay?: (track: MusicTrack) => void;
  onMusicResults?: (query: string, tracks: MusicTrack[]) => void;
  onMusicControl?: (action: MusicControlAction) => void;
}

export type ConnectionStatus = "disconnected" | "connecting" | "connected";

function makeId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function joinSentence(prev: string, next: string): string {
  if (!prev) return next;
  if (!next) return prev;
  const endsWithSpaceOrCjk = /[\s\u3000-\u303f\uff00-\uffef\u4e00-\u9fff]$/.test(prev);
  const startsWithPunct = /^[,.;:!?)\]}>，。！？；：]/.test(next);
  if (endsWithSpaceOrCjk || startsWithPunct) {
    return `${prev}${next}`;
  }
  return `${prev} ${next}`;
}

export function useXiaozhiChat(
  botId: BotId,
  available: boolean,
  listeningMode: ListeningMode,
  musicCallbacks?: XiaozhiMusicCallbacks,
  initialConnectionIds?: Partial<Record<BotId, string>>
) {
  const [connectionStatus, setConnectionStatus] =
    useState<ConnectionStatus>("disconnected");
  const [deviceState, setDeviceState] = useState<DeviceState>("idle");
  const [emotion, setEmotion] = useState("neutral");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [volume, setVolumeState] = useState(80);
  const [muted, setMutedState] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [activeListeningMode, setActiveListeningMode] = useState<ListeningMode | null>(null);
  const [isSpeechActive, setIsSpeechActive] = useState(false);
  const [micLevel, setMicLevel] = useState(0);

  const botIdRef = useRef(botId);
  botIdRef.current = botId;
  const availableRef = useRef(available);
  availableRef.current = available;
  const listeningModeRef = useRef(listeningMode);
  listeningModeRef.current = listeningMode;
  const musicCallbacksRef = useRef(musicCallbacks);
  musicCallbacksRef.current = musicCallbacks;
  // Keeps the randomly assigned connection pinned per language for the entire chat page session.
  const pinnedConnectionIdsRef = useRef<Partial<Record<BotId, string>>>({
    ...initialConnectionIds,
  });
  if (initialConnectionIds) {
    for (const [id, connId] of Object.entries(initialConnectionIds) as [
      BotId,
      string | undefined,
    ][]) {
      if (connId && !pinnedConnectionIdsRef.current[id]) {
        pinnedConnectionIdsRef.current[id] = connId;
      }
    }
  }

  const wsRef = useRef<WebSocket | null>(null);
  const playerRef = useRef<StreamingPcmPlayer | null>(null);
  const recorderRef = useRef<MicrophonePcmRecorder | null>(null);
  const vadGateRef = useRef<VoiceActivityGate>(new VoiceActivityGate());
  const serverListeningStartedRef = useRef(false);

  const deviceStateRef = useRef<DeviceState>("idle");
  const connectionStatusRef = useRef<ConnectionStatus>("disconnected");
  const abortedRef = useRef(false);
  const volumeRef = useRef(80);
  const mutedRef = useRef(false);
  const activeAssistantMsgIdRef = useRef<string | null>(null);
  const lastTypedTextRef = useRef<{ text: string; at: number } | null>(null);
  const activeListeningModeRef = useRef<ListeningMode | null>(null);
  const voiceSessionTokenRef = useRef(0);
  const autoContinueVoiceRef = useRef(false);
  const ttsStopReceivedRef = useRef(false);
  const resumeListenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const micLevelTsRef = useRef(0);

  const readyResolverRef = useRef<{
    resolve: () => void;
    reject: (err: Error) => void;
  } | null>(null);

  const setDeviceStateSynced = useCallback((next: DeviceState) => {
    deviceStateRef.current = next;
    setDeviceState(next);
  }, []);

  const setConnectionStatusSynced = useCallback((next: ConnectionStatus) => {
    connectionStatusRef.current = next;
    setConnectionStatus(next);
  }, []);

  const sendBridgeCommand = useCallback((cmd: ClientToBridgeMessage): boolean => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(cmd));
    return true;
  }, []);

  const clearResumeTimer = useCallback(() => {
    if (resumeListenTimerRef.current) {
      clearTimeout(resumeListenTimerRef.current);
      resumeListenTimerRef.current = null;
    }
  }, []);

  const getPlayer = useCallback((): StreamingPcmPlayer => {
    if (!playerRef.current) {
      playerRef.current = new StreamingPcmPlayer();
      playerRef.current.setVolume(volumeRef.current);
    }
    return playerRef.current;
  }, []);

  const stopMicInternal = useCallback(
    (sendStopToServer: boolean) => {
      if (recorderRef.current?.isRecording()) {
        recorderRef.current.stop();
      }
      vadGateRef.current.reset();
      const hadStartedOnServer = serverListeningStartedRef.current;
      serverListeningStartedRef.current = false;
      activeListeningModeRef.current = null;
      setActiveListeningMode(null);
      setIsRecording(false);
      setIsSpeechActive(false);
      setMicLevel(0);
      if (sendStopToServer && hadStartedOnServer) {
        sendBridgeCommand({ type: "stop_listening" });
      }
    },
    [sendBridgeCommand]
  );

  const startMicInternal = useCallback(
    async (mode: ListeningMode, sessionToken?: number) => {
      if (!recorderRef.current) {
        recorderRef.current = new MicrophonePcmRecorder();
      }
      if (recorderRef.current.isRecording()) return;

      const isManualPtt = mode === "manual";
      vadGateRef.current.reset();
      serverListeningStartedRef.current = false;
      activeListeningModeRef.current = mode;
      setActiveListeningMode(mode);
      setIsSpeechActive(isManualPtt);
      setDeviceStateSynced("listening");

      try {
        await recorderRef.current.start({
          onPcmFrame: (pcmBuffer, level, rms) => {
            const now = performance.now();
            if (now - micLevelTsRef.current > 50) {
              micLevelTsRef.current = now;
              setMicLevel(level);
            }

            if (deviceStateRef.current !== "listening") return;
            const ws = wsRef.current;

            if (isManualPtt) {
              // Push-to-Talk bypasses VAD speech gate so noisy environments never clip audio.
              if (!serverListeningStartedRef.current) {
                serverListeningStartedRef.current = sendBridgeCommand({
                  type: "start_listening",
                  mode: "manual",
                });
              }
              if (
                serverListeningStartedRef.current &&
                ws &&
                ws.readyState === WebSocket.OPEN
              ) {
                ws.send(pcmBuffer);
              }
              return;
            }

            const gate = vadGateRef.current.processFrame(pcmBuffer, rms);

            if (gate.speechStarted) {
              serverListeningStartedRef.current = sendBridgeCommand({
                type: "start_listening",
                mode,
              });
              setIsSpeechActive(true);
            }

            if (
              gate.framesToSend.length > 0 &&
              serverListeningStartedRef.current &&
              ws &&
              ws.readyState === WebSocket.OPEN
            ) {
              for (const frame of gate.framesToSend) {
                ws.send(frame);
              }
            }

            if (gate.silenceTimeout && serverListeningStartedRef.current) {
              // Fallback if server VAD did not finalize after sustained trailing silence.
              stopMicInternal(true);
            }
          },
          onError: (msg) => setErrorBanner(msg),
        });

        // If user released Push-to-Talk before mic/WS finished initializing, stop immediately.
        if (sessionToken !== undefined && sessionToken !== voiceSessionTokenRef.current) {
          stopMicInternal(false);
          setDeviceStateSynced("idle");
          return;
        }

        if (isManualPtt && !serverListeningStartedRef.current) {
          serverListeningStartedRef.current = sendBridgeCommand({
            type: "start_listening",
            mode: "manual",
          });
        }
        setIsRecording(true);
      } catch (err) {
        setErrorBanner(
          err instanceof Error ? err.message : "Không thể mở micro."
        );
        stopMicInternal(false);
        setDeviceStateSynced("idle");
      }
    },
    [sendBridgeCommand, setDeviceStateSynced, stopMicInternal]
  );

  const finalizeAssistantStream = useCallback(() => {
    const activeId = activeAssistantMsgIdRef.current;
    if (!activeId) return;
    activeAssistantMsgIdRef.current = null;
    setMessages((prev) =>
      prev.map((m) => (m.id === activeId ? { ...m, streaming: false } : m))
    );
  }, []);

  const finishSpeakingTurn = useCallback(() => {
    ttsStopReceivedRef.current = false;
    clearResumeTimer();
    if (deviceStateRef.current !== "speaking") return;

    if (autoContinueVoiceRef.current && listeningModeRef.current === "auto") {
      // Wait briefly after speaker drains so room echo settles before re-opening mic.
      resumeListenTimerRef.current = setTimeout(() => {
        resumeListenTimerRef.current = null;
        if (
          autoContinueVoiceRef.current &&
          connectionStatusRef.current === "connected" &&
          deviceStateRef.current === "speaking"
        ) {
          void startMicInternal("auto");
        }
      }, 200);
    } else {
      setDeviceStateSynced("idle");
    }
  }, [clearResumeTimer, setDeviceStateSynced, startMicInternal]);

  // Keep player's playback-drained callback in sync (ports ESP32 MAIN_EVENT_PLAYBACK_DRAINED).
  useEffect(() => {
    const player = getPlayer();
    player.setOnPlaybackDrained(() => {
      if (ttsStopReceivedRef.current && deviceStateRef.current === "speaking") {
        finishSpeakingTurn();
      }
    });
    return () => {
      player.setOnPlaybackDrained(null);
    };
  }, [finishSpeakingTurn, getPlayer]);

  const handleXiaozhiJson = useCallback(
    (payload: Record<string, unknown>) => {
      const type = typeof payload.type === "string" ? payload.type : "";

      if (type === "stt") {
        const text = typeof payload.text === "string" ? payload.text.trim() : "";
        if (!text) return;

        // In auto mode, stop capturing as soon as server VAD finalizes the utterance.
        if (
          activeListeningModeRef.current === "auto" &&
          recorderRef.current?.isRecording()
        ) {
          stopMicInternal(false);
        }

        const lastTyped = lastTypedTextRef.current;
        if (lastTyped && lastTyped.text === text && Date.now() - lastTyped.at < 4000) {
          lastTypedTextRef.current = null;
          return;
        }

        setMessages((prev) => [
          ...prev,
          {
            id: makeId("user"),
            role: "user",
            content: text,
            source: "voice",
            timestamp: Date.now(),
          },
        ]);
        return;
      }

      if (type === "llm") {
        const nextEmotion =
          typeof payload.emotion === "string" ? payload.emotion : undefined;
        if (nextEmotion) {
          setEmotion(nextEmotion);
        }
        return;
      }

      if (type === "tts") {
        const state = typeof payload.state === "string" ? payload.state : "";
        if (state === "start") {
          abortedRef.current = false;
          ttsStopReceivedRef.current = false;
          clearResumeTimer();
          if (recorderRef.current?.isRecording()) {
            stopMicInternal(false);
          }
          setDeviceStateSynced("speaking");
          activeAssistantMsgIdRef.current = null;
          return;
        }

        if (state === "sentence_start") {
          const text = typeof payload.text === "string" ? payload.text.trim() : "";
          if (!text) return;

          setMessages((prev) => {
            const currentId = activeAssistantMsgIdRef.current;
            if (currentId) {
              const idx = prev.findIndex((m) => m.id === currentId);
              if (idx !== -1) {
                const updated = [...prev];
                updated[idx] = {
                  ...updated[idx],
                  content: joinSentence(updated[idx].content, text),
                  streaming: true,
                };
                return updated;
              }
            }
            const nextId = makeId("assistant");
            activeAssistantMsgIdRef.current = nextId;
            return [
              ...prev,
              {
                id: nextId,
                role: "assistant",
                content: text,
                streaming: true,
                timestamp: Date.now(),
              },
            ];
          });
          return;
        }

        if (state === "stop") {
          finalizeAssistantStream();
          if (deviceStateRef.current === "speaking") {
            const playbackIdle =
              mutedRef.current || (playerRef.current?.isPlaybackIdle() ?? true);
            if (playbackIdle) {
              finishSpeakingTurn();
            } else {
              // Defer transition until queued browser TTS audio finishes playing
              // (matches ESP32 Application::HandleStateChangedEvent pending_listening_start_).
              ttsStopReceivedRef.current = true;
            }
          }
          return;
        }
      }

      if (type === "alert") {
        const status = typeof payload.status === "string" ? payload.status : "";
        const message = typeof payload.message === "string" ? payload.message : "";
        const alertEmotion =
          typeof payload.emotion === "string" ? payload.emotion : "warning";
        setEmotion(alertEmotion);
        if (status || message) {
          const isDetectLimitError =
            /detect is only for wake words|do not send long texts|仅用于唤醒词|不要传长文本/i.test(
              `${status} ${message}`
            );
          const content = isDetectLimitError
            ? botIdRef.current === "en"
              ? "Please use Voice to send long messages"
              : "Vui lòng dùng Voice để gửi văn bản dài"
            : status && message
            ? `${status}: ${message}`
            : status || message;

          setMessages((prev) => [
            ...prev,
            {
              id: makeId("sys"),
              role: "system",
              content,
              emotion: alertEmotion,
              source: "alert",
              timestamp: Date.now(),
            },
          ]);
        }
      }
    },
    [
      clearResumeTimer,
      finalizeAssistantStream,
      finishSpeakingTurn,
      setDeviceStateSynced,
      stopMicInternal,
    ]
  );

  const disconnect = useCallback(() => {
    autoContinueVoiceRef.current = false;
    ttsStopReceivedRef.current = false;
    clearResumeTimer();
    stopMicInternal(false);
    playerRef.current?.stop();
    finalizeAssistantStream();

    if (readyResolverRef.current) {
      readyResolverRef.current.reject(new Error("Disconnected"));
      readyResolverRef.current = null;
    }

    const ws = wsRef.current;
    wsRef.current = null;
    if (ws) {
      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "bridge_disconnect" }));
        }
        ws.close();
      } catch {
        // Ignore close error
      }
    }
    setConnectionStatusSynced("disconnected");
    setDeviceStateSynced("idle");
  }, [
    clearResumeTimer,
    finalizeAssistantStream,
    setConnectionStatusSynced,
    setDeviceStateSynced,
    stopMicInternal,
  ]);

  const connect = useCallback(async (): Promise<void> => {
    const targetBotId = botIdRef.current;
    if (!availableRef.current) {
      const msg =
        targetBotId === "en"
          ? "This bot has not been configured yet."
          : "Bot này chưa được quản trị viên cấu hình.";
      setErrorBanner(msg);
      throw new Error(msg);
    }

    if (
      wsRef.current &&
      wsRef.current.readyState === WebSocket.OPEN &&
      connectionStatusRef.current === "connected"
    ) {
      return;
    }

    disconnect();
    setErrorBanner(null);
    setConnectionStatusSynced("connecting");
    setDeviceStateSynced("connecting");

    if (!mutedRef.current) {
      void getPlayer().ensureUnlocked();
    }

    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const bridgeUrl = `${protocol}//${window.location.host}/ws/xiaozhi`;

    return new Promise<void>((resolve, reject) => {
      readyResolverRef.current = { resolve, reject };
      const ws = new WebSocket(bridgeUrl);
      ws.binaryType = "arraybuffer";
      wsRef.current = ws;

      ws.onopen = () => {
        if (wsRef.current !== ws) return;
        const connectCmd: ClientToBridgeMessage = {
          type: "bridge_connect",
          botId: targetBotId,
          connectionId: pinnedConnectionIdsRef.current[targetBotId],
          volume: volumeRef.current,
          muted: mutedRef.current,
        };
        ws.send(JSON.stringify(connectCmd));
      };

      ws.onmessage = (event) => {
        if (wsRef.current !== ws) return;

        if (event.data instanceof ArrayBuffer) {
          if (
            !mutedRef.current &&
            !abortedRef.current &&
            deviceStateRef.current !== "listening"
          ) {
            getPlayer().enqueuePcm16(event.data);
          }
          return;
        }

        if (typeof event.data !== "string") return;
        let msg: BridgeToClientMessage;
        try {
          msg = JSON.parse(event.data) as BridgeToClientMessage;
        } catch {
          return;
        }

        switch (msg.type) {
          case "bridge_connecting":
            setConnectionStatusSynced("connecting");
            setDeviceStateSynced("connecting");
            break;
          case "bridge_ready":
            if (msg.connectionId) {
              pinnedConnectionIdsRef.current[targetBotId] = msg.connectionId;
            }
            setConnectionStatusSynced("connected");
            setDeviceStateSynced("idle");
            getPlayer().setSampleRate(msg.serverSampleRate);
            setErrorBanner(null);
            if (readyResolverRef.current) {
              readyResolverRef.current.resolve();
              readyResolverRef.current = null;
            }
            break;
          case "bridge_error":
            setErrorBanner(msg.message);
            setDeviceStateSynced("error");
            if (readyResolverRef.current) {
              readyResolverRef.current.reject(new Error(msg.message));
              readyResolverRef.current = null;
            }
            break;
          case "bridge_closed":
            stopMicInternal(false);
            finalizeAssistantStream();
            setConnectionStatusSynced("disconnected");
            setDeviceStateSynced("idle");
            if (readyResolverRef.current) {
              readyResolverRef.current.reject(new Error("Connection closed"));
              readyResolverRef.current = null;
            }
            break;
          case "xiaozhi_json":
            handleXiaozhiJson(msg.payload);
            break;
          case "mcp_volume_changed":
            volumeRef.current = msg.volume;
            setVolumeState(msg.volume);
            getPlayer().setVolume(msg.volume);
            break;
          case "mcp_music_play":
            // Stop auto-reopening the mic after TTS finishes so music plays uninterrupted (matches ESP32).
            autoContinueVoiceRef.current = false;
            clearResumeTimer();
            setMessages((prev) => [
              ...prev,
              {
                id: makeId("music"),
                role: "assistant",
                content: `${msg.track.title} — ${msg.track.artist}`,
                source: "music",
                track: msg.track,
                timestamp: Date.now(),
              },
            ]);
            musicCallbacksRef.current?.onMusicPlay?.(msg.track);
            break;
          case "mcp_music_results":
            musicCallbacksRef.current?.onMusicResults?.(msg.query, msg.tracks);
            break;
          case "mcp_music_control":
            musicCallbacksRef.current?.onMusicControl?.(msg.action);
            break;
        }
      };

      ws.onerror = () => {
        if (wsRef.current !== ws) return;
        const msg =
          targetBotId === "en"
            ? "Could not connect to the chat server."
            : "Không thể kết nối tới máy chủ chat.";
        setErrorBanner(msg);
        setConnectionStatusSynced("disconnected");
        setDeviceStateSynced("error");
        if (readyResolverRef.current) {
          readyResolverRef.current.reject(new Error(msg));
          readyResolverRef.current = null;
        }
      };

      ws.onclose = () => {
        if (wsRef.current !== ws) return;
        wsRef.current = null;
        stopMicInternal(false);
        finalizeAssistantStream();
        setConnectionStatusSynced("disconnected");
        setDeviceStateSynced("idle");
        if (readyResolverRef.current) {
          readyResolverRef.current.reject(new Error("Bridge closed"));
          readyResolverRef.current = null;
        }
      };
    });
  }, [
    disconnect,
    finalizeAssistantStream,
    getPlayer,
    handleXiaozhiJson,
    setConnectionStatusSynced,
    setDeviceStateSynced,
    stopMicInternal,
  ]);

  // Reset connection and messages whenever the user switches bot (VI <-> EN).
  const prevBotIdRef = useRef(botId);
  useEffect(() => {
    if (prevBotIdRef.current !== botId) {
      prevBotIdRef.current = botId;
      disconnect();
      setMessages([]);
      setEmotion("neutral");
      setErrorBanner(null);
    }
  }, [botId, disconnect]);

  const abort = useCallback(() => {
    abortedRef.current = true;
    autoContinueVoiceRef.current = false;
    ttsStopReceivedRef.current = false;
    clearResumeTimer();
    playerRef.current?.stop();
    stopMicInternal(false);
    finalizeAssistantStream();
    sendBridgeCommand({ type: "abort" });
    setDeviceStateSynced("idle");
  }, [
    clearResumeTimer,
    finalizeAssistantStream,
    sendBridgeCommand,
    setDeviceStateSynced,
    stopMicInternal,
  ]);

  const sendTextMessage = useCallback(
    async (rawText: string): Promise<boolean> => {
      const text = rawText.trim();
      if (!text) return false;

      setErrorBanner(null);
      if (!mutedRef.current) {
        await getPlayer().ensureUnlocked();
      }

      if (connectionStatusRef.current !== "connected") {
        try {
          await connect();
        } catch {
          return false;
        }
      }

      if (deviceStateRef.current === "speaking") {
        abortedRef.current = true;
        playerRef.current?.stop();
        finalizeAssistantStream();
        sendBridgeCommand({ type: "abort" });
      } else if (deviceStateRef.current === "listening") {
        stopMicInternal(true);
      }

      abortedRef.current = false;
      autoContinueVoiceRef.current = false;
      ttsStopReceivedRef.current = false;
      clearResumeTimer();
      lastTypedTextRef.current = { text, at: Date.now() };

      setMessages((prev) => [
        ...prev,
        {
          id: makeId("user"),
          role: "user",
          content: text,
          source: "text",
          timestamp: Date.now(),
        },
      ]);

      return sendBridgeCommand({ type: "send_text", text });
    },
    [
      clearResumeTimer,
      connect,
      finalizeAssistantStream,
      getPlayer,
      sendBridgeCommand,
      stopMicInternal,
    ]
  );

  const startVoiceListening = useCallback(
    async (modeOverride?: ListeningMode) => {
      const mode = modeOverride ?? listeningModeRef.current;
      const token = ++voiceSessionTokenRef.current;
      setErrorBanner(null);
      clearResumeTimer();
      ttsStopReceivedRef.current = false;
      if (!mutedRef.current) {
        await getPlayer().ensureUnlocked();
      }
      if (token !== voiceSessionTokenRef.current) return;

      if (connectionStatusRef.current !== "connected") {
        try {
          await connect();
        } catch {
          return;
        }
      }
      if (token !== voiceSessionTokenRef.current) return;

      if (deviceStateRef.current === "speaking") {
        abortedRef.current = true;
        playerRef.current?.stop();
        finalizeAssistantStream();
        sendBridgeCommand({ type: "abort" });
      }

      abortedRef.current = false;
      autoContinueVoiceRef.current = mode === "auto";
      await startMicInternal(mode, token);
    },
    [
      clearResumeTimer,
      connect,
      finalizeAssistantStream,
      getPlayer,
      sendBridgeCommand,
      startMicInternal,
    ]
  );

  const stopVoiceListening = useCallback(() => {
    voiceSessionTokenRef.current += 1;
    autoContinueVoiceRef.current = false;
    ttsStopReceivedRef.current = false;
    clearResumeTimer();
    if (deviceStateRef.current === "listening" || recorderRef.current?.isRecording()) {
      stopMicInternal(true);
      setDeviceStateSynced("idle");
    } else {
      activeListeningModeRef.current = null;
      setActiveListeningMode(null);
    }
  }, [clearResumeTimer, setDeviceStateSynced, stopMicInternal]);

  const toggleMute = useCallback(() => {
    const next = !mutedRef.current;
    mutedRef.current = next;
    setMutedState(next);
    if (next) {
      playerRef.current?.stop();
      playerRef.current?.setMuted(true);
      if (ttsStopReceivedRef.current && deviceStateRef.current === "speaking") {
        finishSpeakingTurn();
      }
    } else {
      const player = getPlayer();
      player.setMuted(false);
      void player.ensureUnlocked();
    }
    sendBridgeCommand({ type: "set_muted", muted: next });
  }, [finishSpeakingTurn, getPlayer, sendBridgeCommand]);

  const clearMessages = useCallback(() => {
    activeAssistantMsgIdRef.current = null;
    setMessages([]);
    setEmotion("neutral");
  }, []);

  useEffect(() => {
    return () => {
      clearResumeTimer();
      recorderRef.current?.stop();
      playerRef.current?.dispose();
      const ws = wsRef.current;
      wsRef.current = null;
      if (ws) {
        try {
          ws.close();
        } catch {
          // Ignore
        }
      }
    };
  }, [clearResumeTimer]);

  return {
    connectionStatus,
    deviceState,
    emotion,
    messages,
    errorBanner,
    volume,
    muted,
    isRecording,
    activeListeningMode,
    isSpeechActive,
    micLevel,
    connect,
    disconnect,
    sendTextMessage,
    startVoiceListening,
    stopVoiceListening,
    abort,
    toggleMute,
    clearMessages,
    dismissError: () => setErrorBanner(null),
  };
}
