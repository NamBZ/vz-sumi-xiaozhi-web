import type { IncomingMessage } from "node:http";
import { loadGuardConfig, recordRateLimitEvent } from "./stats-store";

const GLOBAL_IP_WS_KEY = "__xiaozhiIpWsCounts";
const GLOBAL_IP_MSG_KEY = "__xiaozhiIpMsgTimestamps";

type GlobalWithRateLimit = typeof globalThis & {
  [GLOBAL_IP_WS_KEY]?: Map<string, number>;
  [GLOBAL_IP_MSG_KEY]?: Map<string, number[]>;
};

function getIpWsMap(): Map<string, number> {
  const g = globalThis as GlobalWithRateLimit;
  if (!g[GLOBAL_IP_WS_KEY]) {
    g[GLOBAL_IP_WS_KEY] = new Map<string, number>();
  }
  return g[GLOBAL_IP_WS_KEY];
}

function getIpMsgMap(): Map<string, number[]> {
  const g = globalThis as GlobalWithRateLimit;
  if (!g[GLOBAL_IP_MSG_KEY]) {
    g[GLOBAL_IP_MSG_KEY] = new Map<string, number[]>();
  }
  return g[GLOBAL_IP_MSG_KEY];
}

export function extractClientIp(req?: IncomingMessage): string {
  if (!req) return "unknown";
  const pickHeader = (name: string): string => {
    const v = req.headers[name];
    if (Array.isArray(v)) return v[0] || "";
    return typeof v === "string" ? v : "";
  };

  const cfIp = pickHeader("cf-connecting-ip").trim();
  const xff = pickHeader("x-forwarded-for").split(",")[0]?.trim() || "";
  const realIp = pickHeader("x-real-ip").trim();
  const remote = req.socket?.remoteAddress?.trim() || "";
  const raw = cfIp || xff || realIp || remote || "unknown";
  return raw.startsWith("::ffff:") ? raw.slice(7) : raw;
}

/**
 * Attempts to acquire a concurrent WebSocket slot for an IP.
 * Returns { allowed, current, limit }.
 */
export function acquireIpWsSlot(ip: string): {
  allowed: boolean;
  current: number;
  limit: number;
} {
  const guard = loadGuardConfig();
  const map = getIpWsMap();
  const current = map.get(ip) ?? 0;
  if (current >= guard.maxWsPerIp) {
    recordRateLimitEvent();
    return { allowed: false, current, limit: guard.maxWsPerIp };
  }
  map.set(ip, current + 1);
  return { allowed: true, current: current + 1, limit: guard.maxWsPerIp };
}

export function releaseIpWsSlot(ip: string): void {
  const map = getIpWsMap();
  const prev = map.get(ip) ?? 0;
  if (prev <= 1) {
    map.delete(ip);
  } else {
    map.set(ip, prev - 1);
  }
}

export function getActiveIpCount(): number {
  return getIpWsMap().size;
}

/**
 * Sliding-window (60s) message/voice rate limiter per IP.
 */
export function checkIpMessageRateLimit(ip: string): {
  allowed: boolean;
  remaining: number;
  limit: number;
} {
  const guard = loadGuardConfig();
  const limit = guard.maxMessagesPerMinute;
  const now = Date.now();
  const windowStart = now - 60_000;
  const map = getIpMsgMap();

  const existing = map.get(ip) ?? [];
  const recent = existing.filter((ts) => ts >= windowStart);

  if (recent.length >= limit) {
    map.set(ip, recent);
    recordRateLimitEvent();
    return { allowed: false, remaining: 0, limit };
  }

  recent.push(now);
  map.set(ip, recent);

  // Periodically prune stale IP keys when map grows large
  if (map.size > 500) {
    for (const [k, list] of map.entries()) {
      if (list.length === 0 || list[list.length - 1] < windowStart) {
        map.delete(k);
      }
    }
  }

  return { allowed: true, remaining: Math.max(0, limit - recent.length), limit };
}
