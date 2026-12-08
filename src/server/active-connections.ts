import type { BotId } from "../lib/xiaozhi-types";
import { recordPeakOnline } from "./stats-store";

/**
 * Tracks active ready upstream XiaoZhi connections across the Node.js process.
 * Stored on globalThis so both server.ts (WebSocket bridge + periodic monitor)
 * and Next.js App Router API routes share the exact same live session map.
 */
const GLOBAL_ACTIVE_KEY = "__xiaozhiActiveConnectionsMap";
const GLOBAL_ACTIVE_BOTS_KEY = "__xiaozhiActiveBotCounts";
const GLOBAL_RELOAD_KEY = "__xiaozhiHealthSchedulerReload";
const GLOBAL_RUNNING_KEY = "__xiaozhiHealthCheckRunning";

type GlobalWithMonitor = typeof globalThis & {
  [GLOBAL_ACTIVE_KEY]?: Map<string, number>;
  [GLOBAL_ACTIVE_BOTS_KEY]?: Map<BotId, number>;
  [GLOBAL_RELOAD_KEY]?: () => void;
  [GLOBAL_RUNNING_KEY]?: Promise<unknown> | null;
};

function getActiveMap(): Map<string, number> {
  const g = globalThis as GlobalWithMonitor;
  if (!g[GLOBAL_ACTIVE_KEY]) {
    g[GLOBAL_ACTIVE_KEY] = new Map<string, number>();
  }
  return g[GLOBAL_ACTIVE_KEY];
}

function getActiveBotsMap(): Map<BotId, number> {
  const g = globalThis as GlobalWithMonitor;
  if (!g[GLOBAL_ACTIVE_BOTS_KEY]) {
    g[GLOBAL_ACTIVE_BOTS_KEY] = new Map<BotId, number>();
  }
  return g[GLOBAL_ACTIVE_BOTS_KEY];
}

export function markConnectionActive(connectionId: string, botId?: BotId): void {
  if (!connectionId) return;
  const map = getActiveMap();
  map.set(connectionId, (map.get(connectionId) ?? 0) + 1);

  if (botId) {
    const botMap = getActiveBotsMap();
    botMap.set(botId, (botMap.get(botId) ?? 0) + 1);
  }

  let total = 0;
  for (const count of map.values()) total += count;
  try {
    recordPeakOnline(total);
  } catch {
    // Never fail a live WebSocket if stats write fails transiently
  }
}

export function unmarkConnectionActive(connectionId: string, botId?: BotId): void {
  if (!connectionId) return;
  const map = getActiveMap();
  const prev = map.get(connectionId) ?? 0;
  if (prev <= 1) {
    map.delete(connectionId);
  } else {
    map.set(connectionId, prev - 1);
  }

  if (botId) {
    const botMap = getActiveBotsMap();
    const prevBot = botMap.get(botId) ?? 0;
    if (prevBot <= 1) {
      botMap.delete(botId);
    } else {
      botMap.set(botId, prevBot - 1);
    }
  }
}

export function getConnectionActiveCount(connectionId: string): number {
  if (!connectionId) return 0;
  return getActiveMap().get(connectionId) ?? 0;
}

export function isConnectionInUse(connectionId: string): boolean {
  return getConnectionActiveCount(connectionId) > 0;
}

export interface ActiveConnectionsSnapshot {
  total: number;
  byBot: Record<BotId, number>;
  byConnection: Record<string, number>;
}

export function getActiveConnectionsSnapshot(): ActiveConnectionsSnapshot {
  const map = getActiveMap();
  const botMap = getActiveBotsMap();
  const byConnection: Record<string, number> = {};
  let total = 0;
  for (const [id, count] of map.entries()) {
    if (count > 0) {
      byConnection[id] = count;
      total += count;
    }
  }
  return {
    total,
    byBot: {
      vi: botMap.get("vi") ?? 0,
      en: botMap.get("en") ?? 0,
    },
    byConnection,
  };
}

export function registerSchedulerReload(fn: () => void): void {
  (globalThis as GlobalWithMonitor)[GLOBAL_RELOAD_KEY] = fn;
}

export function triggerSchedulerReload(): void {
  (globalThis as GlobalWithMonitor)[GLOBAL_RELOAD_KEY]?.();
}

export function getInflightHealthCheck<T>(): Promise<T> | null {
  return ((globalThis as GlobalWithMonitor)[GLOBAL_RUNNING_KEY] as Promise<T> | null) ?? null;
}

export function setInflightHealthCheck<T>(promise: Promise<T> | null): void {
  (globalThis as GlobalWithMonitor)[GLOBAL_RUNNING_KEY] = promise;
}
