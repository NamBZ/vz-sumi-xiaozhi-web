import { NextResponse } from "next/server";
import {
  addBotConnection,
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

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isBotId(id)) {
    return NextResponse.json({ error: "Bot không tồn tại" }, { status: 404 });
  }

  let body: Record<string, unknown> = {};
  const rawText = await request.text();
  if (rawText.trim()) {
    try {
      const parsed = JSON.parse(rawText) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return NextResponse.json({ error: "JSON không hợp lệ" }, { status: 400 });
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return NextResponse.json({ error: "JSON không hợp lệ" }, { status: 400 });
    }
  }

  const input: BotConnectionUpdate = {};
  for (const key of STRING_FIELDS) {
    if (typeof body[key] === "string") {
      input[key] = (body[key] as string).trim();
    }
  }
  if (typeof body.enabled === "boolean") input.enabled = body.enabled;
  if (body.protocolVersion === 1 || body.protocolVersion === 2 || body.protocolVersion === 3) {
    input.protocolVersion = body.protocolVersion as ProtocolVersion;
  }

  const error = validateConnectionUpdate(input);
  if (error) {
    return NextResponse.json({ error }, { status: 400 });
  }

  const created = addBotConnection(id, input);
  return NextResponse.json(created, { status: 201 });
}
