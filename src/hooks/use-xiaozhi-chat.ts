"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { StreamingPcmPlayer } from "@/lib/audio-player";
import { MicrophonePcmRecorder } from "@/lib/audio-recorder";
import type {
  BotId,
  BridgeToClientMessage,
  ChatMessage,
  ClientToBridgeMessage,
  DeviceState,
  ListeningMode,
} from "@/lib/xiaozhi-types";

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
  listeningMode: ListeningMode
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
  const [micLevel, setMicLevel] = useState(0);

  const botIdRef = useRef(botId);
  botIdRef.current = botId;
  const availableRef = useRef(available);
  availableRef.current = available;
  const listeningModeRef = useRef(listeningMode);
  listeningModeRef.current = listeningMode;

  const wsRef = useRef<WebSocket | null>(null);
  const playerRef = useRef<StreamingPcmPlayer | null>(null);
  const recorderRef = useRef<MicrophonePcmRecorder | null>(null);

  const deviceStateRef = useRef<DeviceState>("idle");
  const connectionStatusRef = useRef<ConnectionStatus>("disconnected");
  const abortedRef = useRef(false);
  const volumeRef = useRef(80);
  const mutedRef = useRef(false);
  const activeAssistantMsgIdRef = useRef<string | null>(null);
  const lastTypedTextRef = useRef<{ text: string; at: number } | null>(null);
  const autoContinueVoiceRef = useRef(false);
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
      setIsRecording(false);
      setMicLevel(0);
      if (sendStopToServer) {
        sendBridgeCommand({ type: "stop_listening" });
      }
    },
    [sendBridgeCommand]
  );

  const startMicInternal = useCallback(
    async (mode: ListeningMode) => {
      if (!recorderRef.current) {
        recorderRef.current = new MicrophonePcmRecorder();
      }
      if (recorderRef.current.isRecording()) return;

      sendBridgeCommand({ type: "start_listening", mode });
      setDeviceStateSynced("listening");

      try {
        await recorderRef.current.start({
          onPcmFrame: (pcmBuffer, level) => {
            const ws = wsRef.current;
            if (
              ws &&
              ws.readyState === WebSocket.OPEN &&
              deviceStateRef.current === "listening"
            ) {
              ws.send(pcmBuffer);
            }
            const now = performance.now();
            if (now - micLevelTsRef.current > 50) {
              micLevelTsRef.current = now;
              setMicLevel(level);
            }
          },
          onError: (msg) => setErrorBanner(msg),
        });
        setIsRecording(true);
      } catch (err) {
        setErrorBanner(
          err instanceof Error ? err.message : "Không thể mở micro."
        );
        sendBridgeCommand({ type: "stop_listening" });
        setDeviceStateSynced("idle");
        setIsRecording(false);
      }
    },
    [sendBridgeCommand, setDeviceStateSynced]
  );

  const finalizeAssistantStream = useCallback(() => {
    const activeId = activeAssistantMsgIdRef.current;
    if (!activeId) return;
    activeAssistantMsgIdRef.current = null;
    setMessages((prev) =>
      prev.map((m) => (m.id === activeId ? { ...m, streaming: false } : m))
    );
  }, []);

  const handleXiaozhiJson = useCallback(
    (payload: Record<string, unknown>) => {
      const type = typeof payload.type === "string" ? payload.type : "";

      if (type === "stt") {
        const text = typeof payload.text === "string" ? payload.text.trim() : "";
        if (!text) return;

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
            if (
              autoContinueVoiceRef.current &&
              listeningModeRef.current === "auto"
            ) {
              void startMicInternal("auto");
            } else {
              setDeviceStateSynced("idle");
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
          setMessages((prev) => [
            ...prev,
            {
              id: makeId("sys"),
              role: "system",
              content: status && message ? `${status}: ${message}` : status || message,
              emotion: alertEmotion,
              source: "alert",
              timestamp: Date.now(),
            },
          ]);
        }
      }
    },
    [finalizeAssistantStream, setDeviceStateSynced, startMicInternal, stopMicInternal]
  );

  const disconnect = useCallback(() => {
    autoContinueVoiceRef.current = false;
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
    playerRef.current?.stop();
    stopMicInternal(false);
    finalizeAssistantStream();
    sendBridgeCommand({ type: "abort" });
    setDeviceStateSynced("idle");
  }, [finalizeAssistantStream, sendBridgeCommand, setDeviceStateSynced, stopMicInternal]);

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
      connect,
      finalizeAssistantStream,
      getPlayer,
      sendBridgeCommand,
      stopMicInternal,
    ]
  );

  const startVoiceListening = useCallback(async () => {
    const mode = listeningModeRef.current;
    setErrorBanner(null);
    if (!mutedRef.current) {
      await getPlayer().ensureUnlocked();
    }

    if (connectionStatusRef.current !== "connected") {
      try {
        await connect();
      } catch {
        return;
      }
    }

    if (deviceStateRef.current === "speaking") {
      abortedRef.current = true;
      playerRef.current?.stop();
      finalizeAssistantStream();
      sendBridgeCommand({ type: "abort" });
    }

    abortedRef.current = false;
    autoContinueVoiceRef.current = mode === "auto";
    await startMicInternal(mode);
  }, [
    connect,
    finalizeAssistantStream,
    getPlayer,
    sendBridgeCommand,
    startMicInternal,
  ]);

  const stopVoiceListening = useCallback(() => {
    autoContinueVoiceRef.current = false;
    if (deviceStateRef.current === "listening" || recorderRef.current?.isRecording()) {
      stopMicInternal(true);
      setDeviceStateSynced("idle");
    }
  }, [setDeviceStateSynced, stopMicInternal]);

  const toggleMute = useCallback(() => {
    const next = !mutedRef.current;
    mutedRef.current = next;
    setMutedState(next);
    if (next) {
      playerRef.current?.stop();
      playerRef.current?.setMuted(true);
    } else {
      const player = getPlayer();
      player.setMuted(false);
      void player.ensureUnlocked();
    }
    sendBridgeCommand({ type: "set_muted", muted: next });
  }, [getPlayer, sendBridgeCommand]);

  const clearMessages = useCallback(() => {
    activeAssistantMsgIdRef.current = null;
    setMessages([]);
    setEmotion("neutral");
  }, []);

  useEffect(() => {
    return () => {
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
  }, []);

  return {
    connectionStatus,
    deviceState,
    emotion,
    messages,
    errorBanner,
    volume,
    muted,
    isRecording,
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
