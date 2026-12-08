import { NextResponse } from "next/server";
import { getBotConnection } from "@/server/bot-store";
import { applyOtaResult } from "@/server/ota-apply";
import { activateOta, checkOta } from "@/server/ota-client";
import { isBotId } from "@/lib/xiaozhi-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string; connId: string }> }
) {
  const { id, connId } = await params;
  if (!isBotId(id)) {
    return NextResponse.json({ error: "Bot không tồn tại" }, { status: 404 });
  }
  const loaded = getBotConnection(id, connId);
  if (!loaded.connection) {
    return NextResponse.json({ error: "Kết nối không tồn tại" }, { status: 404 });
  }

  let { bot, connection } = loaded;
  const result = await activateOta(bot, connection);

  // After a successful binding, query OTA again for refreshed settings (docs/ota.md §4).
  let otaResult = undefined;
  if (result.status === "activated") {
    otaResult = await checkOta(bot, connection);
    const applied = applyOtaResult(id, connection, otaResult);
    bot = applied.bot;
    connection = applied.connection;
  }

  return NextResponse.json({ result, otaResult, bot, connection });
}
