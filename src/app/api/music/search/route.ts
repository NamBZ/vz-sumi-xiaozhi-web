import { NextResponse } from "next/server";
import { isBotId, type BotId } from "@/lib/xiaozhi-types";
import { loadBot } from "@/server/bot-store";
import { searchMusic } from "@/server/music-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const query = (searchParams.get("q") || "").trim().slice(0, 120);
  const artist = (searchParams.get("artist") || "").trim().slice(0, 80);
  const rawBotId = searchParams.get("botId");
  const botId: BotId = isBotId(rawBotId) ? rawBotId : "vi";

  if (!query) {
    return NextResponse.json({ tracks: [] });
  }

  const bot = loadBot(botId);
  const tracks = await searchMusic({
    botId,
    query,
    artist: artist || undefined,
    language: bot.language,
    musicApiUrl: bot.musicApiUrl,
    limit: 10,
  });

  return NextResponse.json(
    { tracks },
    { headers: { "Cache-Control": "no-store" } }
  );
}
