/**
 * Tracks active ready upstream XiaoZhi connections across the Node.js process.
 * Stored on globalThis so both server.ts (WebSocket bridge + periodic monitor)
 * and Next.js App Router API routes share the exact same live session map.
 */
const GLOBAL_ACTIVE_KEY = "__xiaozhiActiveConnectionsMap";
const GLOBAL_RELOAD_KEY = "__xiaozhiHealthSchedulerReload";
const GLOBAL_RUNNING_KEY = "__xiaozhiHealthCheckRunning";

type GlobalWithMonitor = typeof globalThis & {
  [GLOBAL_ACTIVE_KEY]?: Map<string, number>;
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

export function markConnectionActive(connectionId: string): void {
  if (!connectionId) return;
  const map = getActiveMap();
  map.set(connectionId, (map.get(connectionId) ?? 0) + 1);
}

export function unmarkConnectionActive(connectionId: string): void {
  if (!connectionId) return;
  const map = getActiveMap();
  const prev = map.get(connectionId) ?? 0;
  if (prev <= 1) {
    map.delete(connectionId);
  } else {
    map.set(connectionId, prev - 1);
  }
}

export function isConnectionInUse(connectionId: string): boolean {
  if (!connectionId) return false;
  return (getActiveMap().get(connectionId) ?? 0) > 0;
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
