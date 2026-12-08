import type { TelegramConfig } from "./telegram-store";

export interface TelegramSendResult {
  ok: boolean;
  error?: string;
}

export function escapeTelegramHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function getTelegramApiBase(): string {
  return (process.env.TELEGRAM_API_BASE || "https://api.telegram.org").replace(/\/+$/, "");
}

/**
 * Sends an HTML-formatted message using the Telegram Bot API.
 * Never includes the botToken in returned error messages.
 */
export async function sendTelegramMessage(
  cfg: Pick<TelegramConfig, "botToken" | "chatId" | "messageThreadId">,
  htmlText: string
): Promise<TelegramSendResult> {
  const token = cfg.botToken.trim();
  const chatId = cfg.chatId.trim();
  if (!token || !chatId) {
    return { ok: false, error: "Chưa cấu hình Bot Token hoặc Chat ID." };
  }

  const endpoint = `${getTelegramApiBase()}/bot${token}/sendMessage`;
  const payload: Record<string, unknown> = {
    chat_id: chatId,
    text: htmlText.slice(0, 4096),
    parse_mode: "HTML",
    disable_web_page_preview: true,
  };

  const threadRaw = (cfg.messageThreadId || "").trim();
  if (/^\d+$/.test(threadRaw)) {
    const threadId = Number.parseInt(threadRaw, 10);
    if (Number.isSafeInteger(threadId) && threadId > 0) {
      payload.message_thread_id = threadId;
    }
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
      cache: "no-store",
    });

    const rawText = await res.text();
    let parsed: { ok?: boolean; description?: string } | undefined;
    try {
      parsed = JSON.parse(rawText) as { ok?: boolean; description?: string };
    } catch {
      parsed = undefined;
    }

    if (!res.ok || parsed?.ok === false) {
      return {
        ok: false,
        error:
          parsed?.description ||
          `Telegram API trả về HTTP ${res.status}`,
      };
    }

    return { ok: true };
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      return { ok: false, error: "Hết thời gian kết nối tới Telegram API (15s)." };
    }
    const msg = err instanceof Error ? err.message : String(err);
    // Strip token if a network error ever echoed the URL
    return {
      ok: false,
      error: `Không thể gửi tới Telegram: ${msg.replaceAll(token, "***")}`,
    };
  } finally {
    clearTimeout(timeout);
  }
}
