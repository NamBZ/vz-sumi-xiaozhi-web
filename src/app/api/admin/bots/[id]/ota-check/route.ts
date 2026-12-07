import { NextResponse } from "next/server";
import { loadBot } from "@/server/bot-store";
import { applyOtaResult } from "@/server/ota-apply";
import { checkOta } from "@/server/ota-client";
import { isBotId } from "@/lib/xiaozhi-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isBotId(id)) {
    return NextResponse.json({ error: "Bot không tồn tại" }, { status: 404 });
  }
  const bot = loadBot(id);
  const result = await checkOta(bot);
  return NextResponse.json({ result, bot: applyOtaResult(bot, result) });
}
