import { SimChat } from "@/components/sim-chat";
import { BOT_IDS, type BotId } from "@/lib/xiaozhi-types";
import {
  loadAllBots,
  pickRandomAvailableConnection,
  toPublicBot,
} from "@/server/bot-store";
import { loadSeoConfig, type SeoConfig } from "@/server/seo-store";

export const dynamic = "force-dynamic";

function buildJsonLd(seo: SeoConfig) {
  return JSON.stringify({
    "@context": "https://schema.org",
    "@type": "WebApplication",
    name: seo.siteName,
    url: seo.siteUrl,
    description: seo.description,
    applicationCategory: "CommunicationApplication",
    operatingSystem: "All",
    inLanguage: ["vi", "en"],
    offers: {
      "@type": "Offer",
      price: "0",
      priceCurrency: "VND",
    },
    featureList: [
      "Voice Chat Realtime (Opus)",
      "Bilingual Vietnamese & English AI Bots",
      "Built-in Music Search & Player",
    ],
  }).replace(/</g, "\\u003c");
}

export default function HomePage() {
  const all = loadAllBots();
  const publicBots = BOT_IDS.map((id) => toPublicBot(all[id]));
  const initialConnectionIds: Partial<Record<BotId, string>> = {};
  for (const id of BOT_IDS) {
    const picked = pickRandomAvailableConnection(all[id]);
    if (picked) {
      initialConnectionIds[id] = picked.id;
    }
  }
  const seo = loadSeoConfig();

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: buildJsonLd(seo) }}
      />
      <SimChat
        bots={publicBots}
        initialConnectionIds={initialConnectionIds}
        siteName={seo.siteName}
        siteUrl={seo.siteUrl}
      />
    </>
  );
}
