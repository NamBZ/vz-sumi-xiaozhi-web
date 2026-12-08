import { NextResponse } from "next/server";
import { sendDailySummaryNow } from "@/server/health-monitor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  const result = await sendDailySummaryNow(undefined, false);
  return NextResponse.json(result, { status: result.ok ? 200 : 502 });
}
