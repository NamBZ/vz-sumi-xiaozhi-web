import { NextResponse } from "next/server";
import {
  deleteBotConnection,
  updateBotConnection,
  validateConnectionUpdate,
  type BotConnectionUpdate,
} from "@/server/bot-store";
import { isBotId, type ProtocolVersion } from "@/lib/xiaozhi-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STRING_FIELDS = [
  "label",
  "otaUrl",
  "deviceId",
  "clientId",
  "boardName",
  "firmwareVersion",
  "wsUrl",
  "wsToken",
] as const;

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string; connId: string }> }
) {
  const { id, connId } = await params;
  if (!isBotId(id)) {
    return NextResponse.json({ error: "Bot không tồn tại" }, { status: 404 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "JSON không hợp lệ" }, { status: 400 });
  }

  const update: BotConnectionUpdate = {};
  for (const key of STRING_FIELDS) {
    if (typeof body[key] === "string") update[key] = (body[key] as string).trim();
  }
  if (typeof body.enabled === "boolean") update.enabled = body.enabled;
  if (body.protocolVersion === 1 || body.protocolVersion === 2 || body.protocolVersion === 3) {
    update.protocolVersion = body.protocolVersion as ProtocolVersion;
  }

  const error = validateConnectionUpdate(update);
  if (error) {
    return NextResponse.json({ error }, { status: 400 });
  }

  const updated = updateBotConnection(id, connId, update);
  if (!updated) {
    return NextResponse.json({ error: "Kết nối không tồn tại" }, { status: 404 });
  }

  return NextResponse.json(updated);
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string; connId: string }> }
) {
  const { id, connId } = await params;
  if (!isBotId(id)) {
    return NextResponse.json({ error: "Bot không tồn tại" }, { status: 404 });
  }

  const deleted = deleteBotConnection(id, connId);
  if (!deleted) {
    return NextResponse.json({ error: "Kết nối không tồn tại" }, { status: 404 });
  }

  return NextResponse.json(deleted);
}
