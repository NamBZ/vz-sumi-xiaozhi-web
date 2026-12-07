import { NextResponse } from "next/server";
import { loadBot } from "@/server/bot-store";
import { applyOtaResult } from "@/server/ota-apply";
import { activateOta, checkOta } from "@/server/ota-client";
import { isBotId } from "@/lib/xiaozhi-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isBotId(id)) {
    return NextResponse.json({ error: "Bot không tồn tại" }, { status: 404 });
  }
  let bot = loadBot(id);
  const result = await activateOta(bot);

  // After a successful binding, query OTA again for refreshed settings (docs/ota.md §4).
  let otaResult = undefined;
  if (result.status === "activated") {
    otaResult = await checkOta(bot);
    bot = applyOtaResult(bot, otaResult);
  }
  return NextResponse.json({ result, otaResult, bot });
}
