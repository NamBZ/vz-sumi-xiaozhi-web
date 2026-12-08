import { NextResponse } from "next/server";
import { getBotConnection } from "@/server/bot-store";
import { applyOtaResult } from "@/server/ota-apply";
import { checkOta } from "@/server/ota-client";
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
  const { bot, connection } = getBotConnection(id, connId);
  if (!connection) {
    return NextResponse.json({ error: "Kết nối không tồn tại" }, { status: 404 });
  }

  const result = await checkOta(bot, connection);
  const applied = applyOtaResult(id, connection, result);
  return NextResponse.json({ result, bot: applied.bot, connection: applied.connection });
}
