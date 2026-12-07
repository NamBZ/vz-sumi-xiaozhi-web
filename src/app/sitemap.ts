import type { MetadataRoute } from "next";
import { loadSeoConfig } from "@/server/seo-store";

export const dynamic = "force-dynamic";

export default function sitemap(): MetadataRoute.Sitemap {
  const seo = loadSeoConfig();
  return [
    {
      url: seo.siteUrl,
      lastModified: new Date(seo.updatedAt),
      changeFrequency: "daily",
      priority: 1,
      alternates: {
        languages: {
          vi: seo.siteUrl,
          en: seo.siteUrl,
        },
      },
    },
  ];
}
