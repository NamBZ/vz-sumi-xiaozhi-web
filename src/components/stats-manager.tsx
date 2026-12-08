"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertCircle,
  BarChart3,
  CheckCircle2,
  Loader2,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Save,
  Shield,
  ShieldAlert,
  Users,
} from "lucide-react";
import { FlagIcon } from "@/components/svg-icons";
import type { BotId } from "@/lib/xiaozhi-types";
import type { AdminStatsPayload } from "@/server/stats-service";
import type { GuardConfig } from "@/server/stats-store";

interface StatsManagerProps {
  initialStats: AdminStatsPayload;
  onOnlineCountChange?: (total: number) => void;
}

function formatVnClock(ts: number | null): string {
  if (!ts) return "—";
  const d = new Date(ts + 7 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

export function StatsManager({ initialStats, onOnlineCountChange }: StatsManagerProps) {
  const [stats, setStats] = useState<AdminStatsPayload>(initialStats);
  const [guard, setGuard] = useState<GuardConfig>(initialStats.guard);
  const [filterBot, setFilterBot] = useState<"all" | BotId>("all");
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [savingGuard, setSavingGuard] = useState(false);
  const [resettingId, setResettingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const fetchLatestStats = useCallback(
    async (silent = false) => {
      if (!silent) setRefreshing(true);
      try {
        const res = await fetch("/api/admin/stats", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { stats?: AdminStatsPayload };
        if (data.stats) {
          setStats(data.stats);
          onOnlineCountChange?.(data.stats.online.total);
        }
      } catch {
        // Ignore transient poll error
      } finally {
        if (!silent) setRefreshing(false);
      }
    },
    [onOnlineCountChange]
  );

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = setInterval(() => {
      void fetchLatestStats(true);
    }, 5000);
    return () => clearInterval(timer);
  }, [autoRefresh, fetchLatestStats]);

  const handleSaveGuard = async () => {
    setSavingGuard(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/stats", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          maxWsPerIp: guard.maxWsPerIp,
          maxMessagesPerMinute: guard.maxMessagesPerMinute,
          idleTimeoutSeconds: guard.idleTimeoutSeconds,
          circuitBreakerThreshold: guard.circuitBreakerThreshold,
        }),
      });
      const data = (await res.json()) as { guard?: GuardConfig; error?: string };
      if (!res.ok || !data.guard) {
        setFeedback({
          type: "err",
          text: data.error || `Không thể lưu cài đặt bảo vệ (HTTP ${res.status}).`,
        });
        return;
      }
      setGuard(data.guard);
      setFeedback({
        type: "ok",
        text: "Đã lưu cài đặt Rate Limit, Idle Timeout & Circuit Breaker vào SQLite.",
      });
    } catch (err) {
      setFeedback({
        type: "err",
        text: `Lỗi kết nối: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setSavingGuard(false);
    }
  };

  const handleResetCircuit = async (botId: BotId, connectionId: string, label: string) => {
    setResettingId(connectionId);
    setFeedback(null);
    try {
      const res = await fetch(
        `/api/admin/bots/${botId}/connections/${encodeURIComponent(connectionId)}/reset-circuit`,
        { method: "POST" }
      );
      if (!res.ok) {
        setFeedback({ type: "err", text: `Không thể khôi phục circuit cho "${label}".` });
        return;
      }
      setFeedback({
        type: "ok",
        text: `Đã khôi phục Circuit Breaker cho "${label}" — kết nối đã trở lại vòng quay random.`,
      });
      await fetchLatestStats(true);
    } catch (err) {
      setFeedback({
        type: "err",
        text: `Lỗi khôi phục: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setResettingId(null);
    }
  };

  const filteredConnections = useMemo(() => {
    return stats.connections
      .filter((c) => filterBot === "all" || c.botId === filterBot)
      .sort((a, b) => {
        if (a.circuitOpen !== b.circuitOpen) return a.circuitOpen ? -1 : 1;
        if (b.onlineCount !== a.onlineCount) return b.onlineCount - a.onlineCount;
        if (a.botId !== b.botId) return a.botId === "vi" ? -1 : 1;
        return a.label.localeCompare(b.label, "vi", { numeric: true });
      });
  }, [stats.connections, filterBot]);

  const maxHourlyMessages = useMemo(
    () => Math.max(1, ...stats.hourlyToday.map((h) => h.messagesCount)),
    [stats.hourlyToday]
  );

  const trippedCount = stats.connections.filter((c) => c.circuitOpen).length;

  return (
    <div className="flex flex-col gap-6 pb-8">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900">
            Giám sát Realtime &amp; Thống kê ({stats.day})
          </h2>
          <p className="text-xs text-slate-500">
            Dữ liệu lưu bền vững trong SQLite (<code className="font-mono">web/data/sumi.db</code>) ·
            Cập nhật lúc <strong className="text-slate-700">{formatVnClock(stats.generatedAt)}</strong>
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-emerald-600"
            />
            Tự cập nhật (5s)
          </label>
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void fetchLatestStats(false)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs transition hover:border-amber-300 hover:bg-amber-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            Làm mới
          </button>
        </div>
      </div>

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

      {/* 4 Realtime KPI Cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">Đang Online</span>
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600">
              <Users className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-slate-900">{stats.online.total}</span>
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
              {stats.online.activeIpCount} IP
            </span>
          </div>
          <p className="mt-1.5 text-[11px] text-slate-500">
            VI: <strong className="text-slate-700">{stats.online.byBot.vi}</strong> · EN:{" "}
            <strong className="text-slate-700">{stats.online.byBot.en}</strong> · Peak hôm nay:{" "}
            <strong className="text-slate-700">{stats.today.peakOnline}</strong>
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">Lượt chat hôm nay</span>
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-sky-50 text-sky-600">
              <MessageSquare className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-slate-900">
              {stats.today.messagesTotal}
            </span>
            <span className="text-xs font-medium text-slate-500">
              ({stats.today.sessionsTotal} phiên)
            </span>
          </div>
          <p className="mt-1.5 text-[11px] text-slate-500">
            Chữ: <strong className="text-slate-700">{stats.today.messagesText}</strong> · Voice:{" "}
            <strong className="text-slate-700">{stats.today.messagesVoice}</strong>
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">Uptime 24 giờ</span>
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-50 text-amber-600">
              <Activity className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-slate-900">
              {stats.uptime24h.overallPct !== null ? `${stats.uptime24h.overallPct}%` : "—"}
            </span>
            {trippedCount > 0 ? (
              <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                {trippedCount} Circuit mở
              </span>
            ) : null}
          </div>
          <p className="mt-1.5 text-[11px] text-slate-500">
            {stats.uptime24h.okChecks}/{stats.uptime24h.totalChecks} lần health check đạt
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">Tự bảo vệ hôm nay</span>
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-violet-50 text-violet-600">
              <Shield className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-slate-900">
              {stats.today.failoversTotal}
            </span>
            <span className="text-xs font-medium text-slate-500">auto-failover</span>
          </div>
          <p className="mt-1.5 text-[11px] text-slate-500">
            Chặn spam: <strong className="text-slate-700">{stats.today.rateLimitedTotal}</strong> ·
            Ngắt idle: <strong className="text-slate-700">{stats.today.idleDisconnectsTotal}</strong>
          </p>
        </div>
      </div>

      {/* Charts Row: 24h Uptime & Hourly Messages */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Uptime 24h Bar Chart */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Biểu đồ Uptime 24 giờ qua</h3>
              <p className="text-[11px] text-slate-500">
                Mỗi cột tương ứng 1 giờ (di chuột để xem tỷ lệ OK &amp; độ trễ trung bình)
              </p>
            </div>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
              {stats.uptime24h.overallPct !== null ? `${stats.uptime24h.overallPct}%` : "Chưa có"}
            </span>
          </div>

          <div className="flex h-32 items-end gap-1 pt-2">
            {stats.uptime24h.hourlyBuckets.map((b) => {
              const pct = b.uptimePct;
              const heightPct = pct === null ? 14 : Math.max(16, Math.round(pct));
              const barColor =
                pct === null
                  ? "bg-slate-200"
                  : pct >= 95
                  ? "bg-emerald-500 hover:bg-emerald-400"
                  : pct >= 70
                  ? "bg-amber-400 hover:bg-amber-300"
                  : "bg-rose-500 hover:bg-rose-400";
              const tip =
                pct === null
                  ? `${b.label}: Chưa có lần kiểm tra`
                  : `${b.label}: ${pct}% OK (${b.okChecks}/${b.totalChecks})${
                      b.avgLatencyMs ? ` · ${b.avgLatencyMs}ms` : ""
                    }`;
              return (
                <div
                  key={b.hourStart}
                  title={tip}
                  className="flex h-full flex-1 flex-col items-center justify-end gap-1"
                >
                  <div
                    className={`w-full rounded-t-md transition-all ${barColor}`}
                    style={{ height: `${heightPct}%` }}
                  />
                </div>
              );
            })}
          </div>
          <div className="mt-1.5 flex justify-between font-mono text-[10px] text-slate-400">
            <span>{stats.uptime24h.hourlyBuckets[0]?.label}</span>
            <span>{stats.uptime24h.hourlyBuckets[12]?.label}</span>
            <span>{stats.uptime24h.hourlyBuckets[23]?.label}</span>
          </div>
        </section>

        {/* Hourly Activity Today */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Lượt tin nhắn theo giờ hôm nay</h3>
              <p className="text-[11px] text-slate-500">
                Tổng {stats.today.messagesTotal} tin nhắn · VI: {stats.today.messagesVi} · EN:{" "}
                {stats.today.messagesEn}
              </p>
            </div>
            <BarChart3 className="h-4 w-4 text-sky-500" />
          </div>

          <div className="flex h-32 items-end gap-1 pt-2">
            {stats.hourlyToday.map((h) => {
              const heightPct =
                h.messagesCount === 0
                  ? 8
                  : Math.max(16, Math.round((h.messagesCount / maxHourlyMessages) * 100));
              return (
                <div
                  key={h.hour}
                  title={`${h.label}: ${h.messagesCount} tin nhắn · ${h.sessionsCount} phiên · Peak ${h.peakOnline}`}
                  className="flex h-full flex-1 flex-col items-center justify-end"
                >
                  <div
                    className={`w-full rounded-t-md transition-all ${
                      h.messagesCount > 0
                        ? "bg-sky-500 hover:bg-sky-400"
                        : "bg-slate-100"
                    }`}
                    style={{ height: `${heightPct}%` }}
                  />
                </div>
              );
            })}
          </div>
          <div className="mt-1.5 flex justify-between font-mono text-[10px] text-slate-400">
            <span>00:00</span>
            <span>06:00</span>
            <span>12:00</span>
            <span>18:00</span>
            <span>23:00</span>
          </div>
        </section>
      </div>

      {/* Per-Connection Realtime & Circuit Breaker Table */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Trạng thái từng kết nối ({filteredConnections.length})
            </h3>
            <p className="text-xs text-slate-500">
              Hiển thị số người online realtime, 12 lần health check gần nhất và trạng thái Circuit Breaker.
            </p>
          </div>

          <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100/80 p-0.5 text-xs">
            {(["all", "vi", "en"] as const).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilterBot(key)}
                className={`rounded-lg px-2.5 py-1 font-semibold transition ${
                  filterBot === key
                    ? "bg-white text-slate-900 shadow-2xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {key === "all" ? "Tất cả" : key.toUpperCase()}
              </button>
            ))}
          </div>
        </div>

        <div className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200">
          {filteredConnections.map((c) => (
            <div
              key={c.connectionId}
              className={`flex flex-col justify-between gap-2.5 px-3.5 py-3 sm:flex-row sm:items-center ${
                c.circuitOpen ? "bg-rose-50/50" : "bg-white"
              }`}
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <FlagIcon botId={c.botId} className="h-3.5 w-5" />
                  <span className="text-xs font-bold text-slate-900">{c.label}</span>
                  <span className="font-mono text-[11px] text-slate-500">{c.deviceId}</span>
                  {!c.enabled ? (
                    <span className="rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                      Đang tắt
                    </span>
                  ) : null}
                  {c.circuitOpen ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                      <ShieldAlert className="h-3 w-3" />
                      Circuit mở (tạm loại)
                    </span>
                  ) : null}
                </div>

                <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                  <span>
                    Hôm nay: <strong className="text-slate-700">{c.todaySessions}</strong> phiên ·{" "}
                    <strong className="text-slate-700">{c.todayMessages}</strong> tin nhắn
                  </span>
                  {c.todayHandshakeErrors + c.todayHealthFailed > 0 ? (
                    <span className="font-medium text-rose-600">
                      Lỗi hôm nay: {c.todayHandshakeErrors + c.todayHealthFailed}
                    </span>
                  ) : null}
                  {c.latencyMs ? <span className="font-mono">{c.latencyMs}ms</span> : null}
                </div>

                {c.healthError ? (
                  <p className="mt-1 text-[11px] font-medium text-rose-700">{c.healthError}</p>
                ) : null}
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2.5">
                {/* Mini 12-dot Uptime Strip */}
                <div className="flex flex-col items-end gap-0.5">
                  <div className="flex items-center gap-0.5">
                    {c.recentChecks.length > 0 ? (
                      c.recentChecks.map((dot, idx) => (
                        <span
                          key={`${c.connectionId}_${idx}`}
                          title={`${formatVnClock(dot.checkedAt)} — ${dot.ok ? "OK" : "Lỗi"}${
                            dot.latencyMs ? ` (${dot.latencyMs}ms)` : ""
                          }`}
                          className={`h-3.5 w-1.5 rounded-xs ${
                            dot.ok ? "bg-emerald-500" : "bg-rose-500"
                          }`}
                        />
                      ))
                    ) : (
                      <span className="text-[10px] text-slate-400">Chưa check</span>
                    )}
                  </div>
                  <span className="font-mono text-[10px] text-slate-500">
                    {c.uptimePct24h !== null ? `Uptime ${c.uptimePct24h}%` : "24h: —"}
                  </span>
                </div>

                {/* Live Online Badge */}
                <span
                  className={`inline-flex min-w-18 items-center justify-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                    c.onlineCount > 0
                      ? "bg-sky-50 text-sky-700 ring-1 ring-sky-200"
                      : "bg-slate-100 text-slate-500"
                  }`}
                >
                  {c.onlineCount > 0 ? (
                    <>
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-500" />
                      {c.onlineCount} online
                    </>
                  ) : (
                    "Rảnh"
                  )}
                </span>

                {/* Manual Circuit Reset */}
                {c.circuitOpen ? (
                  <button
                    type="button"
                    disabled={resettingId === c.connectionId}
                    onClick={() => void handleResetCircuit(c.botId, c.connectionId, c.label)}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50"
                  >
                    {resettingId === c.connectionId ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <RotateCcw className="h-3 w-3" />
                    )}
                    Khôi phục
                  </button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Guard Settings: Rate Limit, Idle Timeout, Circuit Breaker */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="mb-4 flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet-100 text-violet-700">
            <Shield className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Cấu hình Rate Limit theo IP, Ngắt phiên Idle &amp; Circuit Breaker
            </h3>
            <p className="text-xs text-slate-500">
              Bảo vệ pool MAC khỏi spam nhiều tab và tự động loại kết nối lỗi liên tiếp. Áp dụng ngay không cần khởi động lại.
            </p>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              Tối đa tab WS / IP
            </label>
            <input
              type="number"
              min={1}
              max={50}
              value={guard.maxWsPerIp}
              onChange={(e) =>
                setGuard((g) => ({
                  ...g,
                  maxWsPerIp: Math.max(1, Math.min(50, Number(e.target.value) || 1)),
                }))
              }
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 font-mono text-xs text-slate-900 outline-none focus:border-amber-400 focus:bg-white"
            />
            <p className="mt-1 text-[11px] text-slate-500">Mặc định: 3 kết nối đồng thời</p>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              Tin nhắn / phút / IP
            </label>
            <input
              type="number"
              min={5}
              max={300}
              value={guard.maxMessagesPerMinute}
              onChange={(e) =>
                setGuard((g) => ({
                  ...g,
                  maxMessagesPerMinute: Math.max(5, Math.min(300, Number(e.target.value) || 5)),
                }))
              }
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 font-mono text-xs text-slate-900 outline-none focus:border-amber-400 focus:bg-white"
            />
            <p className="mt-1 text-[11px] text-slate-500">Áp dụng cho cả chữ &amp; lượt nói</p>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              Ngắt phiên idle (giây)
            </label>
            <input
              type="number"
              min={0}
              max={3600}
              value={guard.idleTimeoutSeconds}
              onChange={(e) =>
                setGuard((g) => ({
                  ...g,
                  idleTimeoutSeconds: Math.max(
                    0,
                    Math.min(3600, Number.isNaN(Number(e.target.value)) ? 0 : Number(e.target.value))
                  ),
                }))
              }
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 font-mono text-xs text-slate-900 outline-none focus:border-amber-400 focus:bg-white"
            />
            <p className="mt-1 text-[11px] text-slate-500">Giải phóng MAC (0 = tắt, mặc định 300s)</p>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              Ngưỡng Circuit Breaker
            </label>
            <input
              type="number"
              min={1}
              max={20}
              value={guard.circuitBreakerThreshold}
              onChange={(e) =>
                setGuard((g) => ({
                  ...g,
                  circuitBreakerThreshold: Math.max(1, Math.min(20, Number(e.target.value) || 1)),
                }))
              }
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 font-mono text-xs text-slate-900 outline-none focus:border-amber-400 focus:bg-white"
            />
            <p className="mt-1 text-[11px] text-slate-500">Số lần lỗi liên tiếp để tạm loại</p>
          </div>
        </div>

        <div className="mt-4 flex justify-end border-t border-slate-100 pt-4">
          <button
            type="button"
            disabled={savingGuard}
            onClick={() => void handleSaveGuard()}
            className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-slate-800 disabled:opacity-50"
          >
            {savingGuard ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            Lưu cấu hình bảo vệ
          </button>
        </div>
      </section>
    </div>
  );
}
