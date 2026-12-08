import { loadBot, updateBotConnection } from "./bot-store";
import type {
  BotConfig,
  BotConnection,
  BotId,
  OtaCheckResult,
  ProtocolVersion,
} from "../lib/xiaozhi-types";

/** Applies OTA connection settings to the stored connection (like ESP32 saving them to NVS). */
export function applyOtaResult(
  botId: BotId,
  conn: BotConnection,
  result: OtaCheckResult
): { bot: BotConfig; connection: BotConnection } {
  if (!result.ok) {
    return { bot: loadBot(botId), connection: conn };
  }
  const hasActivation = Boolean(result.activation?.code || result.activation?.challenge);
  const ws = result.websocket;
  const version: ProtocolVersion =
    ws?.version === 2 || ws?.version === 3 ? ws.version : ws?.version === 1 ? 1 : conn.protocolVersion;

  const updated = updateBotConnection(botId, conn.id, {
    wsUrl: ws?.url?.trim() || conn.wsUrl,
    wsToken: typeof ws?.token === "string" ? ws.token : conn.wsToken,
    protocolVersion: version,
    activated: !hasActivation,
  });

  if (!updated) {
    return { bot: loadBot(botId), connection: conn };
  }
  return updated;
}
