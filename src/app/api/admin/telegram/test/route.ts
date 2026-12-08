import { NextResponse } from "next/server";
import { escapeTelegramHtml, sendTelegramMessage } from "@/server/telegram-client";
import { loadTelegramConfig, validateTelegramUpdate } from "@/server/telegram-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const saved = loadTelegramConfig();
  let body: Record<string, unknown> = {};
  try {
    const raw = await request.text();
    if (raw.trim()) {
      body = JSON.parse(raw) as Record<string, unknown>;
    }
  } catch {
    return NextResponse.json({ error: "JSON không hợp lệ" }, { status: 400 });
  }

  const botToken =
    typeof body.botToken === "string" ? body.botToken.trim() : saved.botToken;
  const chatId = typeof body.chatId === "string" ? body.chatId.trim() : saved.chatId;
  const messageThreadId =
    typeof body.messageThreadId === "string"
      ? body.messageThreadId.trim()
      : saved.messageThreadId;

  const validationError = validateTelegramUpdate({ botToken, chatId, messageThreadId });
  if (validationError) {
    return NextResponse.json({ ok: false, error: validationError }, { status: 400 });
  }

  if (!botToken || !chatId) {
    return NextResponse.json(
      { ok: false, error: "Vui lòng nhập đầy đủ Bot Token và Chat ID trước khi gửi thử." },
      { status: 400 }
    );
  }

  const nowStr = new Date().toLocaleString("vi-VN", {
    hour12: false,
    timeZone: "Asia/Ho_Chi_Minh",
  });
  const html = [
    "✅ <b>Sumi Health Monitor — Test thành công!</b>",
    "Hệ thống đã sẵn sàng gửi cảnh báo khi có kết nối XiaoZhi gặp lỗi.",
    `🕒 <i>${escapeTelegramHtml(nowStr)}</i>`,
  ].join("\n");

  const result = await sendTelegramMessage({ botToken, chatId, messageThreadId }, html);
  return NextResponse.json(result, { status: result.ok ? 200 : 502 });
}
