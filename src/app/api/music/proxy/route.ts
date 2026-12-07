import { NextResponse } from "next/server";
import { isBotId } from "@/lib/xiaozhi-types";
import { loadBot } from "@/server/bot-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Proxies audio streams strictly from a bot's configured custom ESP32 Music Server
 * origin (prevents CORS/mixed-content errors without becoming an open SSRF proxy).
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const rawBotId = searchParams.get("botId");
  const rawUrl = searchParams.get("url") || "";

  if (!isBotId(rawBotId) || !rawUrl) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const bot = loadBot(rawBotId);
  if (!bot.musicApiUrl) {
    return NextResponse.json({ error: "Music server not configured" }, { status: 404 });
  }

  let allowedOrigin: string;
  let target: URL;
  try {
    allowedOrigin = new URL(bot.musicApiUrl).origin;
    target = new URL(rawUrl);
  } catch {
    return NextResponse.json({ error: "Invalid URL" }, { status: 400 });
  }

  if (
    (target.protocol !== "http:" && target.protocol !== "https:") ||
    target.origin !== allowedOrigin
  ) {
    return NextResponse.json({ error: "Origin not permitted" }, { status: 403 });
  }

  const headers: Record<string, string> = {};
  const range = request.headers.get("range");
  if (range) {
    headers.Range = range;
  }

  try {
    const upstream = await fetch(target.toString(), {
      headers,
      cache: "no-store",
    });

    if (!upstream.ok && upstream.status !== 206) {
      return new NextResponse("Upstream music stream error", {
        status: upstream.status,
      });
    }

    const outHeaders = new Headers();
    const ct = upstream.headers.get("content-type");
    if (ct) outHeaders.set("Content-Type", ct);
    const cl = upstream.headers.get("content-length");
    if (cl) outHeaders.set("Content-Length", cl);
    const cr = upstream.headers.get("content-range");
    if (cr) outHeaders.set("Content-Range", cr);
    const ar = upstream.headers.get("accept-ranges");
    if (ar) outHeaders.set("Accept-Ranges", ar);
    outHeaders.set("Cache-Control", "no-store");

    return new NextResponse(upstream.body, {
      status: upstream.status,
      headers: outHeaders,
    });
  } catch {
    return new NextResponse("Could not reach custom music server", { status: 502 });
  }
}
