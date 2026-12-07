import type { MetadataRoute } from "next";
import { loadSeoConfig } from "@/server/seo-store";

export const dynamic = "force-dynamic";

export default function manifest(): MetadataRoute.Manifest {
  const seo = loadSeoConfig();
  return {
    name: seo.title,
    short_name: seo.siteName,
    description: seo.description,
    start_url: "/",
    display: "standalone",
    background_color: "#fffbeb",
    theme_color: "#fbbf24",
    lang: "vi",
    icons: [
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
        purpose: "any",
      },
    ],
  };
}
