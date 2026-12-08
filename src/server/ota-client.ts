import { buildActivationUrl, buildOtaHeaders, buildOtaRequestBody } from "../lib/ota-payload";
import type {
  BotConfig,
  BotConnection,
  OtaActivateResult,
  OtaCheckResult,
} from "../lib/xiaozhi-types";

function identityOf(bot: BotConfig, conn: BotConnection) {
  return {
    deviceId: conn.deviceId,
    clientId: conn.clientId,
    boardName: conn.boardName,
    firmwareVersion: conn.firmwareVersion,
    language: bot.language,
  };
}

function parseJson(text: string): Record<string, unknown> | undefined {
  try {
    const v = JSON.parse(text) as unknown;
    return v && typeof v === "object" ? (v as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

function obj<T>(v: unknown): T | undefined {
  return v && typeof v === "object" ? (v as T) : undefined;
}

/** POST <otaUrl> with the device identity (see main/ota.cc CheckVersion). */
export async function checkOta(bot: BotConfig, conn: BotConnection): Promise<OtaCheckResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const identity = identityOf(bot, conn);
    const upstream = await fetch(conn.otaUrl, {
      method: "POST",
      headers: buildOtaHeaders(identity),
      body: JSON.stringify(buildOtaRequestBody(identity)),
      signal: controller.signal,
      cache: "no-store",
    });
    const text = await upstream.text();
    const parsed = parseJson(text);

    if (!upstream.ok) {
      return {
        ok: false,
        httpStatus: upstream.status,
        error:
          (parsed && typeof parsed.message === "string" && parsed.message) ||
          `OTA server trả về HTTP ${upstream.status}${text ? `: ${text.slice(0, 200)}` : ""}`,
        raw: parsed,
      };
    }
    if (!parsed) {
      return { ok: false, httpStatus: upstream.status, error: "OTA server trả về nội dung không phải JSON." };
    }
    return {
      ok: true,
      httpStatus: upstream.status,
      activation: obj(parsed.activation),
      websocket: obj(parsed.websocket),
      mqtt: obj(parsed.mqtt),
      firmware: obj(parsed.firmware),
      serverTime: obj(parsed.server_time),
      raw: parsed,
    };
  } catch (err) {
    return {
      ok: false,
      httpStatus: 502,
      error:
        err instanceof Error && err.name === "AbortError"
          ? "Hết thời gian kết nối tới OTA server (15s)."
          : `Không thể kết nối tới OTA server: ${err instanceof Error ? err.message : String(err)}`,
    };
  } finally {
    clearTimeout(timeout);
  }
}

/** POST <otaUrl>/activate with `{}` (activation v1, see main/ota.cc Activate). */
export async function activateOta(
  bot: BotConfig,
  conn: BotConnection
): Promise<OtaActivateResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  try {
    const upstream = await fetch(buildActivationUrl(conn.otaUrl), {
      method: "POST",
      headers: buildOtaHeaders(identityOf(bot, conn)),
      body: "{}",
      signal: controller.signal,
      cache: "no-store",
    });
    const text = await upstream.text();
    const parsed = parseJson(text);
    const message = parsed && typeof parsed.message === "string" ? parsed.message : undefined;

    if (upstream.status === 200) {
      return {
        status: "activated",
        httpStatus: 200,
        message: message || "Device activated",
        deviceId: parsed && typeof parsed.device_id === "number" ? parsed.device_id : undefined,
      };
    }
    if (upstream.status === 202) {
      return { status: "pending", httpStatus: 202, message: message || "Đang chờ nhập mã trên xiaozhi.me" };
    }
    return {
      status: "error",
      httpStatus: upstream.status,
      message: message || `Kích hoạt thất bại (HTTP ${upstream.status})`,
    };
  } catch (err) {
    return {
      status: "error",
      httpStatus: 502,
      message:
        err instanceof Error && err.name === "AbortError"
          ? "Hết thời gian chờ server kích hoạt."
          : `Lỗi gọi API kích hoạt: ${err instanceof Error ? err.message : String(err)}`,
    };
  } finally {
    clearTimeout(timeout);
  }
}
