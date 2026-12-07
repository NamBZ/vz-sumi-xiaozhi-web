import { NextResponse } from "next/server";
import { updateBot, validateBotUpdate, type BotUpdate } from "@/server/bot-store";
import { isBotId, type ProtocolVersion } from "@/lib/xiaozhi-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STRING_FIELDS = [
  "displayName",
  "greeting",
  "otaUrl",
  "deviceId",
  "clientId",
  "boardName",
  "firmwareVersion",
  "language",
  "wsUrl",
  "wsToken",
  "musicApiUrl",
] as const;

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isBotId(id)) {
    return NextResponse.json({ error: "Bot không tồn tại" }, { status: 404 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "JSON không hợp lệ" }, { status: 400 });
  }

  // Whitelist fields so clients cannot inject arbitrary keys.
  const update: BotUpdate = {};
  for (const key of STRING_FIELDS) {
    if (typeof body[key] === "string") update[key] = (body[key] as string).trim();
  }
  if (typeof body.enabled === "boolean") update.enabled = body.enabled;
  if (body.protocolVersion === 1 || body.protocolVersion === 2 || body.protocolVersion === 3) {
    update.protocolVersion = body.protocolVersion as ProtocolVersion;
  }
  if (typeof body.maxTextLength === "number" && Number.isFinite(body.maxTextLength)) {
    update.maxTextLength = Math.round(body.maxTextLength);
  }

  const error = validateBotUpdate(update);
  if (error) {
    return NextResponse.json({ error }, { status: 400 });
  }

  return NextResponse.json({ bot: updateBot(id, update) });
}
