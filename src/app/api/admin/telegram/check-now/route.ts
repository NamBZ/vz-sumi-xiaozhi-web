import { NextResponse } from "next/server";
import { runHealthCheckCycle } from "@/server/health-monitor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  let notifyTelegram = true;
  let forceAlert = false;

  try {
    const raw = await request.text();
    if (raw.trim()) {
      const body = JSON.parse(raw) as Record<string, unknown>;
      if (typeof body.notifyTelegram === "boolean") {
        notifyTelegram = body.notifyTelegram;
      }
      if (typeof body.forceAlert === "boolean") {
        forceAlert = body.forceAlert;
      }
    }
  } catch {
    // Ignore non-JSON body
  }

  const summary = await runHealthCheckCycle({
    sendAlerts: notifyTelegram,
    forceAlertFailures: forceAlert,
  });

  return NextResponse.json({ summary }, { headers: { "Cache-Control": "no-store" } });
}
