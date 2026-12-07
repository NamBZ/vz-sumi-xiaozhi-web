import { updateBot } from "./bot-store";
import type { BotConfig, OtaCheckResult, ProtocolVersion } from "../lib/xiaozhi-types";

/** Applies OTA connection settings to the stored bot (like ESP32 saving them to NVS). */
export function applyOtaResult(bot: BotConfig, result: OtaCheckResult): BotConfig {
  if (!result.ok) return bot;
  const hasActivation = Boolean(result.activation?.code || result.activation?.challenge);
  const ws = result.websocket;
  const version: ProtocolVersion =
    ws?.version === 2 || ws?.version === 3 ? ws.version : ws?.version === 1 ? 1 : bot.protocolVersion;

  return updateBot(bot.id, {
    wsUrl: ws?.url?.trim() || bot.wsUrl,
    wsToken: typeof ws?.token === "string" ? ws.token : bot.wsToken,
    protocolVersion: version,
    activated: !hasActivation,
  });
}
