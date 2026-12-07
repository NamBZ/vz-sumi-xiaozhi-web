import { NextResponse } from "next/server";
import { loadAllBots } from "@/server/bot-store";
import { BOT_IDS } from "@/lib/xiaozhi-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const bots = loadAllBots();
  return NextResponse.json(
    { bots: BOT_IDS.map((id) => bots[id]) },
    { headers: { "Cache-Control": "no-store" } }
  );
}
