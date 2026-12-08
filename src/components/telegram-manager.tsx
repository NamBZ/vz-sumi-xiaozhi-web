"use client";

import { useMemo, useState } from "react";
import {
  Activity,
  AlertCircle,
  Bell,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Loader2,
  Play,
  Save,
  Send,
  ShieldAlert,
} from "lucide-react";
import { FlagIcon } from "@/components/svg-icons";
import type { HealthCheckRunSummary } from "@/server/health-monitor";
import type {
  ConnectionHealthResult,
  HealthCheckMode,
  HealthMonitorState,
  TelegramConfig,
} from "@/server/telegram-store";

interface TelegramManagerProps {
  initialTelegram: TelegramConfig;
  initialHealth: HealthMonitorState;
  onHealthUpdated?: (health: HealthMonitorState) => void;
}

const INTERVAL_PRESETS = [1, 5, 15, 30, 60];

/** Deterministic Vietnam (UTC+7) timestamp formatter to avoid SSR/client locale mismatch. */
function formatVnTime(ts: number | null): string {
  if (!ts) return "Chưa có";
  const d = new Date(ts + 7 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} ${pad(
    d.getUTCDate()
  )}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
}

export function TelegramManager({
  initialTelegram,
  initialHealth,
  onHealthUpdated,
}: TelegramManagerProps) {
  const [cfg, setCfg] = useState<TelegramConfig>(initialTelegram);
  const [health, setHealth] = useState<HealthMonitorState>(initialHealth);
  const [showToken, setShowToken] = useState(false);

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [sendingSummary, setSendingSummary] = useState(false);
  const [checking, setChecking] = useState(false);
  const [forceAlertOnManual, setForceAlertOnManual] = useState(true);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const patchCfg = (patch: Partial<TelegramConfig>) => {
    setFeedback(null);
    setCfg((prev) => ({ ...prev, ...patch }));
  };

  const handleSave = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/telegram", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled: cfg.enabled,
          botToken: cfg.botToken,
          chatId: cfg.chatId,
          messageThreadId: cfg.messageThreadId,
          intervalMinutes: cfg.intervalMinutes,
          alertCooldownMinutes: cfg.alertCooldownMinutes,
          checkMode: cfg.checkMode,
          notifyOnRecovery: cfg.notifyOnRecovery,
          dailySummaryEnabled: cfg.dailySummaryEnabled,
          dailySummaryTime: cfg.dailySummaryTime,
        }),
      });
      const data = (await res.json()) as { telegram?: TelegramConfig; error?: string };
      if (!res.ok || !data.telegram) {
        setFeedback({
          type: "err",
          text: data.error || `Không thể lưu cài đặt Telegram (HTTP ${res.status}).`,
        });
        return;
      }
      setCfg(data.telegram);
      setFeedback({
        type: "ok",
        text: data.telegram.enabled
          ? `Đã lưu cài đặt Telegram. Lịch kiểm tra định kỳ mỗi ${data.telegram.intervalMinutes} phút đã được áp dụng ngay.`
          : "Đã lưu cài đặt Telegram (chế độ kiểm tra định kỳ đang tắt).",
      });
    } catch (err) {
      setFeedback({
        type: "err",
        text: `Lỗi kết nối: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setSaving(false);
    }
  };

  const handleTestTelegram = async () => {
    setTesting(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/telegram/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          botToken: cfg.botToken,
          chatId: cfg.chatId,
          messageThreadId: cfg.messageThreadId,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setFeedback({
          type: "err",
          text: data.error || `Gửi test Telegram thất bại (HTTP ${res.status}).`,
        });
        return;
      }
      setFeedback({
        type: "ok",
        text: "Đã gửi tin nhắn test tới Telegram thành công! Hãy kiểm tra cuộc trò chuyện Telegram của bạn.",
      });
    } catch (err) {
      setFeedback({
        type: "err",
        text: `Lỗi gửi test Telegram: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSendDailySummary = async () => {
    setSendingSummary(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/telegram/daily-summary", { method: "POST" });
      const data = (await res.json()) as { ok?: boolean; day?: string; error?: string };
      if (!res.ok || !data.ok) {
        setFeedback({
          type: "err",
          text: data.error || `Không thể gửi báo cáo ngày (HTTP ${res.status}).`,
        });
        return;
      }
      setFeedback({
        type: "ok",
        text: `Đã gửi báo cáo tổng kết ngày ${data.day || "hôm nay"} tới Telegram thành công!`,
      });
    } catch (err) {
      setFeedback({
        type: "err",
        text: `Lỗi gửi báo cáo ngày: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setSendingSummary(false);
    }
  };

  const handleCheckNow = async () => {
    setChecking(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/telegram/check-now", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          notifyTelegram: true,
          forceAlert: forceAlertOnManual,
        }),
      });
      const data = (await res.json()) as { summary?: HealthCheckRunSummary; error?: string };
      if (!res.ok || !data.summary) {
        setFeedback({
          type: "err",
          text: data.error || `Kiểm tra thất bại (HTTP ${res.status}).`,
        });
        return;
      }

      const summary = data.summary;
      setHealth(summary.state);
      onHealthUpdated?.(summary.state);

      if (summary.telegramError) {
        setFeedback({
          type: "err",
          text: `Đã kiểm tra ${summary.totalChecked} kết nối (${summary.healthyCount} OK, ${summary.failedCount} lỗi), nhưng gửi Telegram thất bại: ${summary.telegramError}`,
        });
      } else if (summary.failedCount > 0) {
        setFeedback({
          type: "err",
          text:
            `Phát hiện ${summary.failedCount}/${summary.totalChecked} kết nối lỗi.` +
            (summary.telegramSent
              ? ` Đã gửi cảnh báo Telegram (${summary.alertedCount} kết nối).`
              : !cfg.botToken.trim() || !cfg.chatId.trim()
              ? " Chưa gửi Telegram vì chưa lưu Bot Token / Chat ID."
              : " Không gửi lại do đang trong thời gian chờ cooldown."),
        });
      } else {
        setFeedback({
          type: "ok",
          text:
            `Tất cả ${summary.healthyCount}/${summary.totalChecked} kết nối đang hoạt động bình thường.` +
            (summary.recoveredCount > 0
              ? ` Đã gửi thông báo khôi phục cho ${summary.recoveredCount} kết nối.`
              : ""),
        });
      }
    } catch (err) {
      setFeedback({
        type: "err",
        text: `Lỗi kiểm tra kết nối: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setChecking(false);
    }
  };

  const sortedResults = useMemo<ConnectionHealthResult[]>(() => {
    return Object.values(health.results).sort((a, b) => {
      if (a.ok !== b.ok) return a.ok ? 1 : -1;
      if (a.botId !== b.botId) return a.botId === "vi" ? -1 : 1;
      return a.label.localeCompare(b.label, "vi", { numeric: true });
    });
  }, [health.results]);

  const healthyCount = sortedResults.filter((r) => r.ok).length;
  const failedCount = sortedResults.length - healthyCount;

  return (
    <div className="flex flex-col gap-6 pb-8">
      {/* Feedback Banner */}
      {feedback ? (
        <div
          className={`flex items-center gap-2.5 rounded-xl border px-4 py-3 text-xs font-medium ${
            feedback.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-rose-200 bg-rose-50 text-rose-800"
          }`}
        >
          {feedback.type === "ok" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
          )}
          <span>{feedback.text}</span>
        </div>
      ) : null}

      {/* Section 1: Telegram Bot Credentials */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-100 text-sky-700">
              <Send className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                1. Cài đặt Bot Telegram nhận cảnh báo
              </h2>
              <p className="text-xs text-slate-500">
                Token được lưu bảo mật trong SQLite (<code className="font-mono">web/data/sumi.db</code>), không bao giờ gửi xuống trình duyệt công khai.
              </p>
            </div>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700">
            <input
              type="checkbox"
              checked={cfg.enabled}
              onChange={(e) => patchCfg({ enabled: e.target.checked })}
              className="h-4 w-4 rounded accent-sky-600"
            />
            Bật kiểm tra định kỳ
          </label>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              Telegram Bot Token
            </label>
            <div className="flex gap-1.5">
              <input
                type={showToken ? "text" : "password"}
                value={cfg.botToken}
                onChange={(e) => patchCfg({ botToken: e.target.value })}
                placeholder="VD: 1234567890:AAHxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
                className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 font-mono text-xs text-slate-900 outline-none focus:border-sky-400 focus:bg-white focus:ring-2 focus:ring-sky-400/20"
              />
              <button
                type="button"
                onClick={() => setShowToken((v) => !v)}
                className="flex shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white px-2.5 text-slate-600 hover:bg-slate-50"
                title={showToken ? "Ẩn token" : "Hiện token"}
              >
                {showToken ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              Tạo bot qua <code className="font-mono">@BotFather</code> trên Telegram rồi dán API token vào đây.
            </p>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              Chat ID / Group ID
            </label>
            <input
              type="text"
              value={cfg.chatId}
              onChange={(e) => patchCfg({ chatId: e.target.value })}
              placeholder="VD: 123456789 hoặc -1001234567890"
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 font-mono text-xs text-slate-900 outline-none focus:border-sky-400 focus:bg-white focus:ring-2 focus:ring-sky-400/20"
            />
            <p className="mt-1 text-[11px] text-slate-500">
              Nhớ nhắn <code className="font-mono">/start</code> với bot (hoặc thêm bot vào nhóm) trước khi gửi thử.
            </p>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              Topic / Thread ID (tùy chọn)
            </label>
            <input
              type="text"
              value={cfg.messageThreadId}
              onChange={(e) => patchCfg({ messageThreadId: e.target.value.replace(/[^\d]/g, "") })}
              placeholder="Để trống nếu gửi trực tiếp hoặc nhóm thường"
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 font-mono text-xs text-slate-900 outline-none focus:border-sky-400 focus:bg-white focus:ring-2 focus:ring-sky-400/20"
            />
            <p className="mt-1 text-[11px] text-slate-500">
              Dùng khi nhóm Telegram bật Topics và muốn gửi vào một topic riêng.
            </p>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-4">
          <button
            type="button"
            disabled={testing || !cfg.botToken.trim() || !cfg.chatId.trim()}
            onClick={() => void handleTestTelegram()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2 text-xs font-semibold text-sky-800 transition hover:bg-sky-100 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            Gửi tin nhắn test
          </button>

          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-slate-800 disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            Lưu cài đặt Telegram
          </button>
        </div>
      </section>

      {/* Section 2: Periodic Schedule & Rules */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="mb-4 flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
            <Clock className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              2. Lịch kiểm tra định kỳ &amp; Quy tắc cảnh báo
            </h2>
            <p className="text-xs text-slate-500">
              Server tự động kiểm tra mọi kết nối đang bật (không ngắt phiên của người dùng đang chat) và gom các kết nối lỗi gửi về Telegram.
            </p>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-semibold text-slate-700">
                Chu kỳ kiểm tra (phút)
              </label>
              <div className="flex flex-wrap gap-1">
                {INTERVAL_PRESETS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => patchCfg({ intervalMinutes: m })}
                    className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                      cfg.intervalMinutes === m
                        ? "bg-amber-400 font-bold text-slate-950"
                        : "border border-slate-200 bg-slate-50 text-slate-600 hover:border-amber-300 hover:bg-amber-50"
                    }`}
                  >
                    {m}p
                  </button>
                ))}
              </div>
            </div>
            <input
              type="number"
              min={1}
              max={1440}
              value={cfg.intervalMinutes}
              onChange={(e) =>
                patchCfg({
                  intervalMinutes: Math.max(1, Math.min(1440, Number(e.target.value) || 1)),
                })
              }
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 font-mono text-xs text-slate-900 outline-none focus:border-amber-400 focus:bg-white"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              Chờ gửi lại cảnh báo trùng (phút)
            </label>
            <input
              type="number"
              min={0}
              max={1440}
              value={cfg.alertCooldownMinutes}
              onChange={(e) =>
                patchCfg({
                  alertCooldownMinutes: Math.max(
                    0,
                    Math.min(1440, Number.isNaN(Number(e.target.value)) ? 0 : Number(e.target.value))
                  ),
                })
              }
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 font-mono text-xs text-slate-900 outline-none focus:border-amber-400 focus:bg-white"
            />
            <p className="mt-1 text-[11px] text-slate-500">
              Đặt <code className="font-mono">0</code> để luôn gửi mỗi chu kỳ còn lỗi; mặc định 30 phút để chống spam.
            </p>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              Chế độ kiểm tra kết nối
            </label>
            <select
              value={cfg.checkMode}
              onChange={(e) => patchCfg({ checkMode: e.target.value as HealthCheckMode })}
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs text-slate-900 outline-none focus:border-amber-400 focus:bg-white"
            >
              <option value="ota_and_ws">OTA + WebSocket Handshake (Khuyên dùng)</option>
              <option value="ws_only">Chỉ WebSocket Handshake</option>
              <option value="ota_only">Chỉ kiểm tra OTA</option>
            </select>
            <p className="mt-1 text-[11px] text-slate-500">
              OTA + WebSocket phát hiện cả thiết bị bị gỡ kích hoạt trên xiaozhi.me lẫn lỗi kết nối WS.
            </p>
          </div>

          <div className="flex items-center">
            <label className="inline-flex cursor-pointer items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={cfg.notifyOnRecovery}
                onChange={(e) => patchCfg({ notifyOnRecovery: e.target.checked })}
                className="h-4 w-4 rounded accent-emerald-600"
              />
              Gửi thông báo khi kết nối khôi phục (lỗi → OK)
            </label>
          </div>
        </div>

        {/* Daily Summary Schedule */}
        <div className="mt-4 rounded-xl border border-sky-200/80 bg-sky-50/50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-xs font-bold text-slate-900">
                Báo cáo tổng kết cuối ngày qua Telegram
              </h3>
              <p className="mt-0.5 text-[11px] text-slate-600">
                Tự động gửi tổng lượt chat, online cao nhất, uptime và top kết nối hay lỗi nhất mỗi ngày (giờ VN UTC+7).
              </p>
            </div>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-sky-200 bg-white px-3 py-1 text-xs font-semibold text-slate-700">
              <input
                type="checkbox"
                checked={cfg.dailySummaryEnabled}
                onChange={(e) => patchCfg({ dailySummaryEnabled: e.target.checked })}
                className="h-4 w-4 rounded accent-sky-600"
              />
              Bật báo cáo ngày
            </label>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <label className="text-xs font-semibold text-slate-700">Giờ gửi (UTC+7):</label>
              <input
                type="time"
                value={cfg.dailySummaryTime}
                onChange={(e) => patchCfg({ dailySummaryTime: e.target.value })}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 outline-none focus:border-sky-400"
              />
              {cfg.lastDailySummaryDate ? (
                <span className="text-[11px] text-slate-500">
                  Gửi tự động gần nhất: <strong className="text-slate-700">{cfg.lastDailySummaryDate}</strong>
                </span>
              ) : null}
            </div>

            <button
              type="button"
              disabled={sendingSummary || !cfg.botToken.trim() || !cfg.chatId.trim()}
              onClick={() => void handleSendDailySummary()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-sky-300 bg-white px-3 py-1.5 text-xs font-semibold text-sky-800 transition hover:bg-sky-100 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {sendingSummary ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
              Gửi báo cáo ngày ngay
            </button>
          </div>
        </div>

        <div className="mt-4 flex justify-end border-t border-slate-100 pt-4">
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-slate-800 disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            Lưu lịch kiểm tra
          </button>
        </div>
      </section>

      {/* Section 3: Live Health Status & Manual Check */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
              <Activity className="h-4 w-4" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-bold text-slate-900">
                  3. Trạng thái kiểm tra gần nhất
                </h2>
                {sortedResults.length > 0 ? (
                  <>
                    <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
                      {healthyCount} OK
                    </span>
                    {failedCount > 0 ? (
                      <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 ring-1 ring-rose-200">
                        {failedCount} lỗi
                      </span>
                    ) : null}
                  </>
                ) : null}
              </div>
              <p className="mt-0.5 text-xs text-slate-500">
                Lần kiểm tra cuối: <strong className="text-slate-700">{formatVnTime(health.lastRunAt)}</strong>
                {health.lastDurationMs ? ` (${(health.lastDurationMs / 1000).toFixed(1)}s)` : ""}
                {health.lastAlertSentAt
                  ? ` · Cảnh báo Tele cuối: ${formatVnTime(health.lastAlertSentAt)}`
                  : ""}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-medium text-slate-700">
              <input
                type="checkbox"
                checked={forceAlertOnManual}
                onChange={(e) => setForceAlertOnManual(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-amber-500"
              />
              Báo Tele ngay nếu lỗi
            </label>
            <button
              type="button"
              disabled={checking}
              onClick={() => void handleCheckNow()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-amber-400 px-3.5 py-2 text-xs font-bold text-slate-950 shadow-xs transition hover:bg-amber-300 disabled:opacity-50"
            >
              {checking ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5 fill-current" />
              )}
              {checking ? "Đang kiểm tra..." : "Kiểm tra tất cả ngay"}
            </button>
          </div>
        </div>

        {health.lastAlertError ? (
          <div className="mb-4 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>Lỗi gửi Telegram gần nhất: {health.lastAlertError}</span>
          </div>
        ) : null}

        {sortedResults.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-6 py-8 text-center">
            <Bell className="h-5 w-5 text-slate-400" />
            <p className="text-xs text-slate-500">
              Chưa có dữ liệu kiểm tra. Nhấn <strong>Kiểm tra tất cả ngay</strong> để chạy thử ngay lập tức.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200">
            {sortedResults.map((item) => (
              <div
                key={item.connectionId}
                className={`flex flex-col justify-between gap-2 px-3.5 py-2.5 sm:flex-row sm:items-center ${
                  item.ok ? "bg-white" : "bg-rose-50/40"
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <FlagIcon botId={item.botId} className="h-3.5 w-5" />
                    <span className="text-xs font-bold text-slate-900">{item.label}</span>
                    <span className="font-mono text-[11px] text-slate-500">{item.deviceId}</span>
                    {item.latencyMs ? (
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                        {item.latencyMs}ms
                      </span>
                    ) : null}
                    {item.circuitOpen ? (
                      <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                        Circuit mở
                      </span>
                    ) : null}
                  </div>
                  {item.error ? (
                    <p className="mt-1 text-xs font-medium text-rose-700">{item.error}</p>
                  ) : null}
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {item.ok ? (
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                        item.skippedActive
                          ? "bg-sky-50 text-sky-700 ring-1 ring-sky-200"
                          : "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                      }`}
                    >
                      <CheckCircle2 className="h-3 w-3" />
                      {item.skippedActive ? "Đang chat" : "Hoạt động"}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-0.5 text-[11px] font-semibold text-rose-700">
                      <AlertCircle className="h-3 w-3" />
                      Lỗi{item.consecutiveFailures > 1 ? ` ×${item.consecutiveFailures}` : ""}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
