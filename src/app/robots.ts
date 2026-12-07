import type { MetadataRoute } from "next";
import { loadSeoConfig } from "@/server/seo-store";

export const dynamic = "force-dynamic";

export default function robots(): MetadataRoute.Robots {
  const seo = loadSeoConfig();
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/admin", "/admin/", "/api/", "/ws/"],
      },
    ],
    sitemap: `${seo.siteUrl}/sitemap.xml`,
    host: seo.siteUrl,
  };
}
