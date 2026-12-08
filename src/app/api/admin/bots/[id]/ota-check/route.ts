import { NextResponse } from "next/server";
import { loadBot } from "@/server/bot-store";
import { applyOtaResult } from "@/server/ota-apply";
import { checkOta } from "@/server/ota-client";
import { isBotId } from "@/lib/xiaozhi-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isBotId(id)) {
    return NextResponse.json({ error: "Bot không tồn tại" }, { status: 404 });
  }

  let connectionId: string | undefined;
  try {
    const raw = await request.text();
    if (raw.trim()) {
      const body = JSON.parse(raw) as { connectionId?: unknown };
      if (typeof body.connectionId === "string") {
        connectionId = body.connectionId.trim();
      }
    }
  } catch {
    // Ignore non-JSON body on legacy endpoint
  }

  const bot = loadBot(id);
  const connection = connectionId
    ? bot.connections.find((c) => c.id === connectionId)
    : bot.connections[0];
  if (!connection) {
    return NextResponse.json({ error: "Kết nối không tồn tại" }, { status: 404 });
  }

  const result = await checkOta(bot, connection);
  const applied = applyOtaResult(id, connection, result);
  return NextResponse.json({ result, bot: applied.bot, connection: applied.connection });
}
