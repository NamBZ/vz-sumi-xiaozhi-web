import { NextResponse } from "next/server";
import { loadAllBots, toPublicBot } from "@/server/bot-store";
import { BOT_IDS } from "@/lib/xiaozhi-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Public list of chat bots (no tokens or device identity). */
export async function GET() {
  const bots = loadAllBots();
  return NextResponse.json(
    { bots: BOT_IDS.map((id) => toPublicBot(bots[id])) },
    { headers: { "Cache-Control": "no-store" } }
  );
}
