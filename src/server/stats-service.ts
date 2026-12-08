import { BOT_IDS, type BotId } from "../lib/xiaozhi-types";
import {
  getActiveConnectionsSnapshot,
  type ActiveConnectionsSnapshot,
} from "./active-connections";
import { isConnectionAvailable, loadAllBots } from "./bot-store";
import { getVnDateKey } from "./db";
import { getActiveIpCount } from "./rate-limiter";
import {
  getDailyConnectionStats,
  getDailyStats,
  getHourlyActivity,
  getUptime24hReport,
  loadGuardConfig,
  type DailyStatsSummary,
  type GuardConfig,
  type HourlyActivityPoint,
  type UptimeBucket,
} from "./stats-store";
import { loadConnectionHealthMap } from "./telegram-store";

export interface AdminConnectionStatItem {
  connectionId: string;
  botId: BotId;
  label: string;
  deviceId: string;
  enabled: boolean;
  available: boolean;
  onlineCount: number;
  healthOk: boolean | null;
  healthError?: string;
  circuitOpen: boolean;
  consecutiveFailures: number;
  latencyMs?: number;
  uptimePct24h: number | null;
  totalChecks24h: number;
  recentChecks: Array<{ ok: boolean; checkedAt: number; latencyMs: number | null }>;
  todaySessions: number;
  todayMessages: number;
  todayHandshakeErrors: number;
  todayHealthFailed: number;
}

export interface AdminStatsPayload {
  generatedAt: number;
  day: string;
  online: ActiveConnectionsSnapshot & { activeIpCount: number };
  today: DailyStatsSummary;
  hourlyToday: HourlyActivityPoint[];
  uptime24h: {
    overallPct: number | null;
    totalChecks: number;
    okChecks: number;
    hourlyBuckets: UptimeBucket[];
  };
  connections: AdminConnectionStatItem[];
  guard: GuardConfig;
}

export function buildAdminStatsPayload(): AdminStatsPayload {
  const now = Date.now();
  const day = getVnDateKey(now);
  const bots = loadAllBots();
  const onlineSnap = getActiveConnectionsSnapshot();
  const activeIpCount = getActiveIpCount();
  const today = getDailyStats(day);
  const hourlyToday = getHourlyActivity(day);
  const uptime = getUptime24hReport(now);
  const healthMap = loadConnectionHealthMap();
  const dailyConns = getDailyConnectionStats(day);
  const dailyByConn = new Map(dailyConns.map((c) => [c.connectionId, c]));
  const guard = loadGuardConfig();

  const connections: AdminConnectionStatItem[] = [];
  for (const botId of BOT_IDS) {
    const bot = bots[botId];
    for (const conn of bot.connections) {
      const h = healthMap[conn.id];
      const u = uptime.byConnection[conn.id];
      const d = dailyByConn.get(conn.id);
      connections.push({
        connectionId: conn.id,
        botId,
        label: conn.label,
        deviceId: conn.deviceId,
        enabled: bot.enabled && conn.enabled,
        available: bot.enabled && isConnectionAvailable(conn),
        onlineCount: onlineSnap.byConnection[conn.id] ?? 0,
        healthOk: h ? h.ok : null,
        healthError: h?.error,
        circuitOpen: Boolean(h?.circuitOpen),
        consecutiveFailures: h?.consecutiveFailures ?? 0,
        latencyMs: h?.latencyMs,
        uptimePct24h: u?.uptimePct24h ?? null,
        totalChecks24h: u?.totalChecks24h ?? 0,
        recentChecks: u?.recentChecks ?? [],
        todaySessions: d?.sessionsCount ?? 0,
        todayMessages: d?.messagesCount ?? 0,
        todayHandshakeErrors: d?.handshakeErrors ?? 0,
        todayHealthFailed: d?.healthChecksFailed ?? 0,
      });
    }
  }

  return {
    generatedAt: now,
    day,
    online: {
      ...onlineSnap,
      activeIpCount,
    },
    today,
    hourlyToday,
    uptime24h: {
      overallPct: uptime.overallPct,
      totalChecks: uptime.totalChecks,
      okChecks: uptime.okChecks,
      hourlyBuckets: uptime.hourlyBuckets,
    },
    connections,
    guard,
  };
}
