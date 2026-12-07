import { NextResponse } from "next/server";
import { loadSeoConfig, saveSeoConfig, type SeoFaqItem } from "@/server/seo-store";
import { isValidHttpUrl } from "@/lib/device-identity";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(
    { seo: loadSeoConfig() },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function PUT(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "JSON không hợp lệ" }, { status: 400 });
  }

  if (typeof body.siteUrl === "string" && body.siteUrl.trim() && !isValidHttpUrl(body.siteUrl)) {
    return NextResponse.json(
      { error: "Site URL phải bắt đầu bằng http:// hoặc https://" },
      { status: 400 }
    );
  }
  if (
    typeof body.ogImageUrl === "string" &&
    body.ogImageUrl.trim() &&
    !isValidHttpUrl(body.ogImageUrl)
  ) {
    return NextResponse.json(
      { error: "OG Image URL phải bắt đầu bằng http:// hoặc https://" },
      { status: 400 }
    );
  }

  const patch: Parameters<typeof saveSeoConfig>[0] = {};
  const strFields = [
    "siteUrl",
    "siteName",
    "title",
    "description",
    "ogTitle",
    "ogDescription",
    "ogImageUrl",
    "googleSiteVerification",
    "introHeading",
    "introText",
  ] as const;

  for (const key of strFields) {
    if (typeof body[key] === "string") {
      patch[key] = body[key] as string;
    }
  }
  if (typeof body.showSeoSection === "boolean") {
    patch.showSeoSection = body.showSeoSection;
  }
  if (Array.isArray(body.keywords)) {
    patch.keywords = body.keywords.filter((k): k is string => typeof k === "string");
  }
  if (Array.isArray(body.faqs)) {
    patch.faqs = body.faqs as SeoFaqItem[];
  }

  return NextResponse.json({ seo: saveSeoConfig(patch) });
}
