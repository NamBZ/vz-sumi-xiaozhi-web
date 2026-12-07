"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  Loader2,
  Lock,
  Radio,
  RefreshCw,
  Save,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Wifi,
} from "lucide-react";
import { SeoManager } from "@/components/seo-manager";
import { FlagIcon, MascotSvg } from "@/components/svg-icons";
import type { SeoConfig } from "@/server/seo-store";
import {
  generateClientUuid,
  generateMacAddress,
  isValidHttpUrl,
  isValidMac,
  isValidUuid,
  isValidWsUrl,
} from "@/lib/device-identity";
import {
  BOT_IDS,
  DEFAULT_OTA_URL,
  DEFAULT_XIAOZHI_WS_URL,
  type BotConfig,
  type BotId,
  type OtaActivateResult,
  type OtaCheckResult,
  type ProtocolVersion,
} from "@/lib/xiaozhi-types";

interface AdminDashboardProps {
  initialBots: Record<BotId, BotConfig>;
  initialSeo: SeoConfig;
}

const BOT_META: Record<BotId, { title: string; subtitle: string }> = {
  vi: {
    title: "Bot Tiếng Việt",
    subtitle: "Kết nối bot Sumi Tiếng Việt (vi-VN)",
  },
  en: {
    title: "English Bot",
    subtitle: "Sumi bot connection for English (en-US)",
  },
};

export function AdminDashboard({ initialBots, initialSeo }: AdminDashboardProps) {
  const [section, setSection] = useState<"bots" | "seo">("bots");
  const [activeTab, setActiveTab] = useState<BotId>("vi");
  const [bots, setBots] = useState<Record<BotId, BotConfig>>(initialBots);
  const [saving, setSaving] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  const [otaResults, setOtaResults] = useState<Partial<Record<BotId, OtaCheckResult>>>({});
  const [checkingOta, setCheckingOta] = useState(false);
  const [pollingBotId, setPollingBotId] = useState<BotId | null>(null);
  const [activationStatus, setActivationStatus] = useState<string | null>(null);
  const [activationAttempts, setActivationAttempts] = useState(0);

  const [showToken, setShowToken] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [showRawOta, setShowRawOta] = useState(false);

  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollingBotRef = useRef<BotId | null>(null);

  const stopPolling = useCallback(() => {
    pollingBotRef.current = null;
    setPollingBotId(null);
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => stopPolling(), [stopPolling]);

  const bot = bots[activeTab];
  const otaResult = otaResults[activeTab];

  const updateLocalBot = useCallback(
    (id: BotId, patch: Partial<BotConfig>) => {
      setSaveFeedback(null);
      setBots((prev) => ({
        ...prev,
        [id]: { ...prev[id], ...patch },
      }));
    },
    []
  );

  const copyText = useCallback(async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 1600);
    } catch {
      // Clipboard API unavailable
    }
  }, []);

  const persistBot = useCallback(async (target: BotConfig): Promise<BotConfig | null> => {
    setSaving(true);
    setSaveFeedback(null);
    try {
      const res = await fetch(`/api/admin/bots/${target.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          displayName: target.displayName,
          enabled: target.enabled,
          greeting: target.greeting,
          otaUrl: target.otaUrl,
          deviceId: target.deviceId,
          clientId: target.clientId,
          boardName: target.boardName,
          firmwareVersion: target.firmwareVersion,
          language: target.language,
          wsUrl: target.wsUrl,
          wsToken: target.wsToken,
          protocolVersion: target.protocolVersion,
          maxTextLength: target.maxTextLength,
          musicApiUrl: target.musicApiUrl,
        }),
      });
      const data = (await res.json()) as { bot?: BotConfig; error?: string };
      if (!res.ok || !data.bot) {
        setSaveFeedback({
          type: "err",
          text: data.error || `Không thể lưu cấu hình (HTTP ${res.status}).`,
        });
        return null;
      }
      setBots((prev) => ({ ...prev, [target.id]: data.bot! }));
      setSaveFeedback({ type: "ok", text: "Đã lưu cấu hình lên máy chủ." });
      return data.bot;
    } catch (err) {
      setSaveFeedback({
        type: "err",
        text: `Lỗi kết nối: ${err instanceof Error ? err.message : String(err)}`,
      });
      return null;
    } finally {
      setSaving(false);
    }
  }, []);

  const pollActivationOnce = useCallback(
    async (id: BotId, attempt: number) => {
      if (pollingBotRef.current !== id) return;
      setActivationAttempts(attempt);
      setActivationStatus(`Đang kiểm tra kích hoạt trên xiaozhi.me (lần ${attempt})...`);

      try {
        const res = await fetch(`/api/admin/bots/${id}/activate`, { method: "POST" });
        const data = (await res.json()) as {
          result?: OtaActivateResult;
          otaResult?: OtaCheckResult;
          bot?: BotConfig;
        };

        if (pollingBotRef.current !== id) return;

        if (data.bot) {
          setBots((prev) => ({ ...prev, [id]: data.bot! }));
        }
        if (data.otaResult) {
          setOtaResults((prev) => ({ ...prev, [id]: data.otaResult! }));
        }

        if (data.result?.status === "activated") {
          stopPolling();
          setActivationStatus("Kích hoạt thành công! Đã tự động cập nhật cấu hình từ OTA.");
          setSaveFeedback({ type: "ok", text: "Thiết bị đã kích hoạt và lưu thành công." });
          return;
        }

        if (data.result?.status === "pending") {
          setActivationStatus(
            `Đang chờ xác nhận mã trên xiaozhi.me — thử lại sau 3 giây (lần ${attempt})...`
          );
          if (attempt < 40 && pollingBotRef.current === id) {
            pollTimerRef.current = setTimeout(() => {
              void pollActivationOnce(id, attempt + 1);
            }, 3000);
          } else {
            stopPolling();
            setActivationStatus("Hết phiên tự động kiểm tra. Nhấn Kiểm tra lại sau khi nhập mã.");
          }
          return;
        }

        stopPolling();
        setActivationStatus(data.result?.message || "Kích hoạt thất bại.");
      } catch (err) {
        if (pollingBotRef.current !== id) return;
        setActivationStatus(
          `Lỗi mạng khi kiểm tra kích hoạt: ${err instanceof Error ? err.message : String(err)}`
        );
        if (attempt < 40) {
          pollTimerRef.current = setTimeout(() => {
            void pollActivationOnce(id, attempt + 1);
          }, 5000);
        } else {
          stopPolling();
        }
      }
    },
    [stopPolling]
  );

  const startPolling = useCallback(
    (id: BotId) => {
      stopPolling();
      pollingBotRef.current = id;
      setPollingBotId(id);
      void pollActivationOnce(id, 1);
    },
    [pollActivationOnce, stopPolling]
  );

  const handleOtaCheck = async () => {
    stopPolling();
    setActivationStatus(null);
    const saved = await persistBot(bot);
    if (!saved) return;

    setCheckingOta(true);
    try {
      const res = await fetch(`/api/admin/bots/${saved.id}/ota-check`, {
        method: "POST",
      });
      const data = (await res.json()) as {
        result?: OtaCheckResult;
        bot?: BotConfig;
        error?: string;
      };
      if (data.bot) {
        setBots((prev) => ({ ...prev, [saved.id]: data.bot! }));
      }
      if (data.result) {
        setOtaResults((prev) => ({ ...prev, [saved.id]: data.result! }));
        if (data.result.ok && data.result.activation?.challenge) {
          startPolling(saved.id);
        } else if (data.result.ok) {
          setActivationStatus("Thiết bị đã được kích hoạt trên máy chủ.");
        }
      } else if (data.error) {
        setSaveFeedback({ type: "err", text: data.error });
      }
    } catch (err) {
      setSaveFeedback({
        type: "err",
        text: `Lỗi gọi OTA: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setCheckingOta(false);
    }
  };

  const handleSwitchTab = (id: BotId) => {
    if (id === activeTab) return;
    stopPolling();
    setSaveFeedback(null);
    setActivationStatus(null);
    setShowRawOta(false);
    setActiveTab(id);
  };

  const isBotReady = (b: BotConfig) => b.enabled && isValidWsUrl(b.wsUrl);
  const activationCode = otaResult?.activation?.code;
  const mqttOnly = Boolean(otaResult?.ok && otaResult.mqtt && !otaResult.websocket?.url);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-100 shadow-sm ring-1 ring-amber-300/70">
              <MascotSvg emotion="happy" className="h-7 w-7" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold tracking-tight text-slate-900">
                  Sumi Admin
                </h1>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 ring-1 ring-emerald-200">
                  <Lock className="h-3 w-3" />
                  Basic Auth
                </span>
              </div>
              <p className="text-xs text-slate-500">
                Quản lý cấu hình xiaozhi.me cho 2 bot Tiếng Việt &amp; English
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <nav className="inline-flex rounded-xl border border-slate-200 bg-slate-100/80 p-1">
              <button
                type="button"
                onClick={() => setSection("bots")}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  section === "bots"
                    ? "bg-white text-slate-900 shadow-2xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Bot VI &amp; EN
              </button>
              <button
                type="button"
                onClick={() => setSection("seo")}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  section === "seo"
                    ? "bg-white text-slate-900 shadow-2xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Globe className="h-3.5 w-3.5 text-amber-600" />
                SEO Tool
              </button>
            </nav>

            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs transition hover:border-amber-300 hover:bg-amber-50 hover:text-amber-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Mở trang Chat</span>
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-6 sm:px-6">
        {section === "seo" ? (
          <SeoManager initialSeo={initialSeo} />
        ) : (
          <>
        {/* 2-Bot Selector Cards */}
        <div className="grid gap-3 sm:grid-cols-2">
          {BOT_IDS.map((id) => {
            const b = bots[id];
            const meta = BOT_META[id];
            const ready = isBotReady(b);
            const selected = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => handleSwitchTab(id)}
                className={`flex items-center justify-between gap-3 rounded-2xl border p-4 text-left transition ${
                  selected
                    ? "border-amber-400 bg-white shadow-md shadow-amber-500/10 ring-2 ring-amber-400/25"
                    : "border-slate-200 bg-white/70 hover:border-slate-300 hover:bg-white"
                }`}
              >
                <div className="flex items-center gap-3">
                  <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-50 ring-1 ring-amber-200/70">
                    <FlagIcon botId={id} className="h-5 w-7" />
                  </span>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-slate-900">
                        {meta.title}
                      </span>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                        {b.displayName}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500">{meta.subtitle}</p>
                  </div>
                </div>

                <span
                  className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                    !b.enabled
                      ? "bg-slate-100 text-slate-500"
                      : ready
                      ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                      : "bg-amber-50 text-amber-700 ring-1 ring-amber-200"
                  }`}
                >
                  {!b.enabled ? "Đang tắt" : ready ? "Sẵn sàng" : "Chưa có WS"}
                </span>
              </button>
            );
          })}
        </div>

        {/* Save / Error Banner */}
        {saveFeedback ? (
          <div
            className={`flex items-center gap-2.5 rounded-xl border px-4 py-3 text-xs font-medium ${
              saveFeedback.type === "ok"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-rose-200 bg-rose-50 text-rose-800"
            }`}
          >
            {saveFeedback.type === "ok" ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
            )}
            <span>{saveFeedback.text}</span>
          </div>
        ) : null}

        {/* Section 1: Display & Profile */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                1. Hiển thị trên trang Chat ({BOT_META[activeTab].title})
              </h2>
              <p className="text-xs text-slate-500">
                Thông tin người dùng nhìn thấy khi chọn bot này tại trang chủ.
              </p>
            </div>
            <label className="inline-flex cursor-pointer items-center gap-2.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={bot.enabled}
                onChange={(e) => updateLocalBot(activeTab, { enabled: e.target.checked })}
                className="h-4 w-4 rounded accent-amber-500"
              />
              Bật bot này
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                Tên hiển thị của Bot
              </label>
              <input
                type="text"
                value={bot.displayName}
                onChange={(e) =>
                  updateLocalBot(activeTab, { displayName: e.target.value })
                }
                className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 text-sm text-slate-900 outline-none transition focus:border-amber-400 focus:bg-white focus:ring-2 focus:ring-amber-400/20"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                Ngôn ngữ (Accept-Language)
              </label>
              <input
                type="text"
                value={bot.language}
                onChange={(e) =>
                  updateLocalBot(activeTab, { language: e.target.value })
                }
                className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 font-mono text-xs text-slate-900 outline-none transition focus:border-amber-400 focus:bg-white focus:ring-2 focus:ring-amber-400/20"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                Lời chào mở đầu
              </label>
              <input
                type="text"
                value={bot.greeting}
                onChange={(e) =>
                  updateLocalBot(activeTab, { greeting: e.target.value })
                }
                className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 text-sm text-slate-900 outline-none transition focus:border-amber-400 focus:bg-white focus:ring-2 focus:ring-amber-400/20"
              />
            </div>
          </div>
        </section>

        {/* Section 2: Device Identity */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
                <ShieldCheck className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  2. Định danh thiết bị (riêng cho bot {activeTab.toUpperCase()})
                </h2>
                <p className="text-xs text-slate-500">
                  Mỗi bot dùng MAC và Client-Id riêng để gắn với 2 nhân vật / giọng đọc khác nhau trên xiaozhi.me.
                </p>
              </div>
            </div>
            {bot.activated ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Đã kích hoạt
              </span>
            ) : (
              <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-700 ring-1 ring-amber-200">
                Chưa xác minh OTA
              </span>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                Device-Id (MAC Address)
              </label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={bot.deviceId}
                  onChange={(e) =>
                    updateLocalBot(activeTab, {
                      deviceId: e.target.value,
                      activated: false,
                    })
                  }
                  className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 font-mono text-xs text-slate-900 outline-none focus:border-amber-400 focus:bg-white"
                />
                <button
                  type="button"
                  onClick={() => copyText("mac", bot.deviceId)}
                  title="Sao chép MAC"
                  className="flex shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white px-2.5 text-slate-600 hover:bg-slate-50"
                >
                  {copiedKey === "mac" ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    stopPolling();
                    updateLocalBot(activeTab, {
                      deviceId: generateMacAddress(),
                      activated: false,
                    });
                  }}
                  title="Tạo MAC mới"
                  className="flex shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white px-2.5 text-slate-600 hover:bg-slate-50"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
              </div>
              {!isValidMac(bot.deviceId) ? (
                <p className="mt-1 text-[11px] text-rose-600">
                  MAC phải có định dạng xx:xx:xx:xx:xx:xx.
                </p>
              ) : null}
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                Client-Id (UUID v4)
              </label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={bot.clientId}
                  onChange={(e) =>
                    updateLocalBot(activeTab, {
                      clientId: e.target.value,
                      activated: false,
                    })
                  }
                  className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 font-mono text-xs text-slate-900 outline-none focus:border-amber-400 focus:bg-white"
                />
                <button
                  type="button"
                  onClick={() => copyText("uuid", bot.clientId)}
                  title="Sao chép Client-Id"
                  className="flex shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white px-2.5 text-slate-600 hover:bg-slate-50"
                >
                  {copiedKey === "uuid" ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    stopPolling();
                    updateLocalBot(activeTab, {
                      clientId: generateClientUuid(),
                      activated: false,
                    });
                  }}
                  title="Tạo UUID mới"
                  className="flex shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white px-2.5 text-slate-600 hover:bg-slate-50"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
              </div>
              {!isValidUuid(bot.clientId) ? (
                <p className="mt-1 text-[11px] text-rose-600">
                  Client-Id phải đúng chuẩn UUID v4.
                </p>
              ) : null}
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                Board Name
              </label>
              <input
                type="text"
                value={bot.boardName}
                onChange={(e) =>
                  updateLocalBot(activeTab, { boardName: e.target.value })
                }
                className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 font-mono text-xs text-slate-900 outline-none focus:border-amber-400 focus:bg-white"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                Firmware Version
              </label>
              <input
                type="text"
                value={bot.firmwareVersion}
                onChange={(e) =>
                  updateLocalBot(activeTab, { firmwareVersion: e.target.value })
                }
                className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 font-mono text-xs text-slate-900 outline-none focus:border-amber-400 focus:bg-white"
              />
            </div>
          </div>
        </section>

        {/* Section 3: OTA & Activation */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="mb-4 flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
              <Server className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                3. Kết nối OTA &amp; Kích hoạt với xiaozhi.me
              </h2>
              <p className="text-xs text-slate-500">
                Gửi cấu hình lên OTA để lấy mã 6 số kích hoạt và tự động điền WebSocket endpoint.
              </p>
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-semibold text-slate-700">OTA URL</label>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => updateLocalBot(activeTab, { otaUrl: DEFAULT_OTA_URL })}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:border-amber-300 hover:bg-amber-50 hover:text-amber-900"
                >
                  xiaozhi.me chính thức
                </button>
                <button
                  type="button"
                  onClick={() =>
                    updateLocalBot(activeTab, {
                      otaUrl: "http://127.0.0.1:8003/xiaozhi/ota/",
                    })
                  }
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:border-amber-300 hover:bg-amber-50 hover:text-amber-900"
                >
                  Self-host Local (8003)
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="url"
                value={bot.otaUrl}
                onChange={(e) => updateLocalBot(activeTab, { otaUrl: e.target.value })}
                placeholder={DEFAULT_OTA_URL}
                className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 font-mono text-xs text-slate-900 outline-none focus:border-amber-400 focus:bg-white"
              />
              <button
                type="button"
                disabled={checkingOta || saving || !isValidHttpUrl(bot.otaUrl)}
                onClick={() => void handleOtaCheck()}
                className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-amber-400 px-4 py-2 text-xs font-bold text-slate-950 shadow-xs transition hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {checkingOta ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Wifi className="h-4 w-4" />
                )}
                {checkingOta ? "Đang kiểm tra..." : "Lưu & Kiểm tra OTA"}
              </button>
            </div>

            {otaResult && !otaResult.ok ? (
              <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{otaResult.error || "Kiểm tra OTA thất bại."}</span>
              </div>
            ) : null}

            {activationCode ? (
              <div className="rounded-xl border border-amber-300 bg-amber-50/70 p-4">
                <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
                  <div className="space-y-1">
                    <p className="text-xs font-bold uppercase tracking-wider text-amber-800">
                      Mã kích hoạt thiết bị ({BOT_META[activeTab].title})
                    </p>
                    <p className="text-xs text-slate-700">
                      Đăng nhập{" "}
                      <a
                        href="https://xiaozhi.me"
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-semibold text-amber-800 underline hover:text-amber-950"
                      >
                        xiaozhi.me
                        <ExternalLink className="h-3 w-3" />
                      </a>{" "}
                      → Thêm thiết bị và nhập mã 6 số này:
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="rounded-xl border border-amber-300 bg-white px-4 py-2 font-mono text-2xl font-extrabold tracking-[0.28em] text-amber-700 shadow-xs">
                      {activationCode}
                    </div>
                    <button
                      type="button"
                      onClick={() => copyText("activation", activationCode)}
                      className="flex h-11 w-11 items-center justify-center rounded-xl border border-amber-200 bg-white text-slate-700 hover:bg-amber-100"
                      title="Sao chép mã kích hoạt"
                    >
                      {copiedKey === "activation" ? (
                        <Check className="h-4 w-4 text-emerald-600" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-amber-200/80 pt-3">
                  <div className="flex items-center gap-2 text-xs text-amber-900">
                    {pollingBotId === activeTab ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-600" />
                    ) : null}
                    <span>{activationStatus || "Đang chờ xác nhận kích hoạt."}</span>
                  </div>
                  {pollingBotId === activeTab ? (
                    <button
                      type="button"
                      onClick={stopPolling}
                      className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-100"
                    >
                      Dừng tự động ({activationAttempts})
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => startPolling(activeTab)}
                      className="rounded-lg bg-amber-500 px-3 py-1 text-[11px] font-semibold text-white hover:bg-amber-600"
                    >
                      Kiểm tra kích hoạt ngay
                    </button>
                  )}
                </div>
              </div>
            ) : null}

            {otaResult?.ok ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      OTA HTTP {otaResult.httpStatus}
                    </span>
                    {otaResult.websocket?.url ? (
                      <span className="rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
                        Đã tự điền WebSocket
                      </span>
                    ) : null}
                    {otaResult.mqtt?.endpoint ? (
                      <span className="rounded bg-slate-200/80 px-2 py-0.5 text-[11px] text-slate-700">
                        MQTT: {otaResult.mqtt.endpoint}
                      </span>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowRawOta((v) => !v)}
                    className="text-[11px] font-medium text-slate-600 underline hover:text-slate-900"
                  >
                    {showRawOta ? "Ẩn JSON OTA" : "Xem JSON OTA"}
                  </button>
                </div>

                {mqttOnly ? (
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                    <span>
                      OTA chỉ trả về cấu hình <code className="font-mono">mqtt</code>. Bạn có thể
                      điền WebSocket endpoint bên dưới.
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        updateLocalBot(activeTab, { wsUrl: DEFAULT_XIAOZHI_WS_URL })
                      }
                      className="rounded-md bg-amber-400/80 px-2 py-1 font-semibold text-slate-950 hover:bg-amber-400"
                    >
                      Điền {DEFAULT_XIAOZHI_WS_URL}
                    </button>
                  </div>
                ) : null}

                {showRawOta && otaResult.raw ? (
                  <pre className="mt-3 max-h-48 overflow-auto rounded-lg bg-slate-900 p-3 font-mono text-[11px] text-slate-100">
                    {JSON.stringify(otaResult.raw, null, 2)}
                  </pre>
                ) : null}
              </div>
            ) : null}
          </div>
        </section>

        {/* Section 4: WebSocket Endpoint */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="mb-4 flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet-100 text-violet-700">
              <Radio className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                4. Kết nối WebSocket (lưu bảo mật trên server)
              </h2>
              <p className="text-xs text-slate-500">
                Token và URL chỉ dùng ở Node.js WebSocket bridge, không bao giờ gửi xuống trình duyệt người dùng.
              </p>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-700">
                  WebSocket URL
                </label>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      updateLocalBot(activeTab, { wsUrl: DEFAULT_XIAOZHI_WS_URL })
                    }
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] text-slate-600 hover:border-amber-300 hover:bg-amber-50"
                  >
                    {DEFAULT_XIAOZHI_WS_URL}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateLocalBot(activeTab, {
                        wsUrl: "ws://127.0.0.1:8000/xiaozhi/v1/",
                      })
                    }
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] text-slate-600 hover:border-amber-300 hover:bg-amber-50"
                  >
                    ws://127.0.0.1:8000/xiaozhi/v1/
                  </button>
                </div>
              </div>
              <input
                type="text"
                value={bot.wsUrl}
                onChange={(e) => updateLocalBot(activeTab, { wsUrl: e.target.value })}
                placeholder="wss://api.tenclass.net/xiaozhi/v1/ hoặc ws://127.0.0.1:8000/xiaozhi/v1/"
                className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 font-mono text-xs text-slate-900 outline-none focus:border-amber-400 focus:bg-white"
              />
              {bot.wsUrl && !isValidWsUrl(bot.wsUrl) ? (
                <p className="mt-1 text-[11px] text-rose-600">
                  WebSocket URL phải bắt đầu bằng ws:// hoặc wss://.
                </p>
              ) : null}
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                Authorization Token (tùy chọn)
              </label>
              <div className="flex gap-1.5">
                <input
                  type={showToken ? "text" : "password"}
                  value={bot.wsToken}
                  onChange={(e) =>
                    updateLocalBot(activeTab, { wsToken: e.target.value })
                  }
                  placeholder="Tự lấy từ OTA hoặc nhập thủ công"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 font-mono text-xs text-slate-900 outline-none focus:border-amber-400 focus:bg-white"
                />
                <button
                  type="button"
                  onClick={() => setShowToken((v) => !v)}
                  className="flex shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white px-2.5 text-slate-600 hover:bg-slate-50"
                  title={showToken ? "Ẩn token" : "Hiện token"}
                >
                  {showToken ? (
                    <EyeOff className="h-3.5 w-3.5" />
                  ) : (
                    <Eye className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                Protocol Version
              </label>
              <select
                value={bot.protocolVersion}
                onChange={(e) =>
                  updateLocalBot(activeTab, {
                    protocolVersion: Number(e.target.value) as ProtocolVersion,
                  })
                }
                className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs text-slate-900 outline-none focus:border-amber-400 focus:bg-white"
              >
                <option value={1}>v1 (Raw Opus - Mặc định)</option>
                <option value={2}>v2 (Timestamp header)</option>
                <option value={3}>v3 (Compact header)</option>
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                Music Server URL (ESP32 compatible · tùy chọn)
              </label>
              <input
                type="url"
                value={bot.musicApiUrl}
                onChange={(e) =>
                  updateLocalBot(activeTab, { musicApiUrl: e.target.value })
                }
                placeholder="Để trống để dùng Apple iTunes mặc định, hoặc nhập http://127.0.0.1:2233"
                className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 font-mono text-xs text-slate-900 outline-none focus:border-amber-400 focus:bg-white"
              />
              {bot.musicApiUrl && !isValidHttpUrl(bot.musicApiUrl) ? (
                <p className="mt-1 text-[11px] text-rose-600">
                  Music Server URL phải bắt đầu bằng http:// hoặc https://.
                </p>
              ) : (
                <p className="mt-1 text-[11px] text-slate-500">
                  Tương thích API <code className="font-mono">/stream_pcm?song=...&amp;url=true</code>{" "}
                  của xiaozhi-esp32 music server (hỗ trợ phát full bài &amp; lời LRC). Trên{" "}
                  <span className="font-medium text-slate-700">xiaozhi.me</span> nên thêm vào
                  Role Prompt: <code className="font-mono">Khi yêu cầu nghe nhạc, dùng MCP tool self.music.play_song</code>.
                </p>
              )}
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                Giới hạn ký tự nhập văn bản (Text input)
              </label>
              <div className="flex flex-wrap items-center gap-3">
                <input
                  type="number"
                  min={1}
                  max={1000}
                  value={bot.maxTextLength}
                  onChange={(e) =>
                    updateLocalBot(activeTab, {
                      maxTextLength: Math.max(1, Math.min(1000, Number(e.target.value) || 1)),
                    })
                  }
                  className="w-28 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 font-mono text-xs text-slate-900 outline-none focus:border-amber-400 focus:bg-white"
                />
                <p className="text-xs text-slate-500">
                  Mặc định <strong className="text-slate-700">16 ký tự</strong> (giới hạn{" "}
                  <code className="font-mono">listen/detect</code> của xiaozhi.me). Có thể tăng lên
                  nếu dùng server tự host.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Footer Save Action */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-8">
          <p className="text-xs text-slate-500">
            Cấu hình được lưu vào <code className="font-mono text-slate-700">web/data/bots.json</code>{" "}
            và áp dụng ngay cho phiên chat mới.
          </p>
          <button
            type="button"
            disabled={saving}
            onClick={() => void persistBot(bot)}
            className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-slate-800 disabled:opacity-50"
          >
            {saving ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Save className="h-4 w-4" />
            )}
            Lưu cấu hình {BOT_META[activeTab].title}
          </button>
        </div>
          </>
        )}
      </main>
    </div>
  );
}
