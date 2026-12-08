import { NextResponse } from "next/server";
import { isBotId } from "@/lib/xiaozhi-types";
import { getBotConnection } from "@/server/bot-store";
import { resetConnectionCircuit } from "@/server/telegram-store";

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
  const { connection } = getBotConnection(id, connId);
  if (!connection) {
    return NextResponse.json({ error: "Kết nối không tồn tại" }, { status: 404 });
  }

  resetConnectionCircuit(connId);
  return NextResponse.json({ ok: true, connectionId: connId });
}
