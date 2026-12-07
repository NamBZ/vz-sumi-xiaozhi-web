import type { MetadataRoute } from "next";
import { loadSeoConfig } from "@/server/seo-store";

export const dynamic = "force-dynamic";

export default function manifest(): MetadataRoute.Manifest {
  const seo = loadSeoConfig();
  const shortName = seo.siteName.length <= 12 ? seo.siteName : "Sumi";

  return {
    id: "/",
    name: seo.siteName || "Sumi Chat",
    short_name: shortName,
    description: seo.description,
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#fffdf7",
    theme_color: "#fbbf24",
    lang: "vi",
    categories: ["entertainment", "utilities", "social"],
    icons: [
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-maskable-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "maskable",
      },
      {
        src: "/icons/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
        purpose: "any",
      },
    ],
    shortcuts: [
      {
        name: "Chat Tiếng Việt",
        short_name: "Tiếng Việt",
        description: "Trò chuyện cùng Sumi Tiếng Việt",
        url: "/?bot=vi",
        icons: [{ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
      },
      {
        name: "Chat English",
        short_name: "English",
        description: "Chat with Sumi in English",
        url: "/?bot=en",
        icons: [{ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
      },
    ],
    screenshots: [
      {
        src: "/og-thumbnail.png",
        sizes: "1200x630",
        type: "image/png",
        form_factor: "wide",
        label: "Sumi Chat — Trợ lý AI giọng nói & nghe nhạc",
      },
    ],
  };
}
