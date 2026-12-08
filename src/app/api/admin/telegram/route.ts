import { NextResponse } from "next/server";
import { triggerSchedulerReload } from "@/server/active-connections";
import {
  loadHealthState,
  loadTelegramConfig,
  saveTelegramConfig,
  validateTelegramUpdate,
  type HealthCheckMode,
  type TelegramConfigUpdate,
} from "@/server/telegram-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(
    {
      telegram: loadTelegramConfig(),
      health: loadHealthState(),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function PUT(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "JSON không hợp lệ" }, { status: 400 });
  }

  const update: TelegramConfigUpdate = {};
  if (typeof body.enabled === "boolean") update.enabled = body.enabled;
  if (typeof body.botToken === "string") update.botToken = body.botToken.trim();
  if (typeof body.chatId === "string") update.chatId = body.chatId.trim();
  if (typeof body.messageThreadId === "string") {
    update.messageThreadId = body.messageThreadId.trim();
  }
  if (typeof body.intervalMinutes === "number" && Number.isFinite(body.intervalMinutes)) {
    update.intervalMinutes = Math.round(body.intervalMinutes);
  }
  if (
    typeof body.alertCooldownMinutes === "number" &&
    Number.isFinite(body.alertCooldownMinutes)
  ) {
    update.alertCooldownMinutes = Math.round(body.alertCooldownMinutes);
  }
  if (
    body.checkMode === "ota_and_ws" ||
    body.checkMode === "ws_only" ||
    body.checkMode === "ota_only"
  ) {
    update.checkMode = body.checkMode as HealthCheckMode;
  }
  if (typeof body.notifyOnRecovery === "boolean") {
    update.notifyOnRecovery = body.notifyOnRecovery;
  }
  if (typeof body.dailySummaryEnabled === "boolean") {
    update.dailySummaryEnabled = body.dailySummaryEnabled;
  }
  if (typeof body.dailySummaryTime === "string") {
    update.dailySummaryTime = body.dailySummaryTime.trim();
  }

  const error = validateTelegramUpdate(update);
  if (error) {
    return NextResponse.json({ error }, { status: 400 });
  }

  const telegram = saveTelegramConfig(update);
  triggerSchedulerReload();

  return NextResponse.json({ telegram });
}
