import { NextResponse } from "next/server";
import { buildAdminStatsPayload } from "@/server/stats-service";
import {
  saveGuardConfig,
  validateGuardUpdate,
  type GuardConfigUpdate,
} from "@/server/stats-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(
    { stats: buildAdminStatsPayload() },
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

  const update: GuardConfigUpdate = {};
  if (typeof body.maxWsPerIp === "number" && Number.isFinite(body.maxWsPerIp)) {
    update.maxWsPerIp = Math.round(body.maxWsPerIp);
  }
  if (
    typeof body.maxMessagesPerMinute === "number" &&
    Number.isFinite(body.maxMessagesPerMinute)
  ) {
    update.maxMessagesPerMinute = Math.round(body.maxMessagesPerMinute);
  }
  if (typeof body.idleTimeoutSeconds === "number" && Number.isFinite(body.idleTimeoutSeconds)) {
    update.idleTimeoutSeconds = Math.round(body.idleTimeoutSeconds);
  }
  if (
    typeof body.circuitBreakerThreshold === "number" &&
    Number.isFinite(body.circuitBreakerThreshold)
  ) {
    update.circuitBreakerThreshold = Math.round(body.circuitBreakerThreshold);
  }

  const error = validateGuardUpdate(update);
  if (error) {
    return NextResponse.json({ error }, { status: 400 });
  }

  const guard = saveGuardConfig(update);
  return NextResponse.json({ guard });
}
