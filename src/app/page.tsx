import { SeoSection } from "@/components/seo-section";
import { SimChat } from "@/components/sim-chat";
import { BOT_IDS } from "@/lib/xiaozhi-types";
import { loadAllBots, toPublicBot } from "@/server/bot-store";
import { loadSeoConfig, type SeoConfig } from "@/server/seo-store";

export const dynamic = "force-dynamic";

function buildJsonLd(seo: SeoConfig) {
  const graph: Record<string, unknown>[] = [
    {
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
    },
  ];

  if (seo.faqs.length > 0) {
    graph.push({
      "@type": "FAQPage",
      mainEntity: seo.faqs.map((faq) => ({
        "@type": "Question",
        name: faq.question,
        acceptedAnswer: {
          "@type": "Answer",
          text: faq.answer,
        },
      })),
    });
  }

  return JSON.stringify({
    "@context": "https://schema.org",
    "@graph": graph,
  }).replace(/</g, "\\u003c");
}

export default function HomePage() {
  const all = loadAllBots();
  const publicBots = BOT_IDS.map((id) => toPublicBot(all[id]));
  const seo = loadSeoConfig();

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: buildJsonLd(seo) }}
      />
      <SimChat bots={publicBots} />
      <SeoSection seo={seo} />
    </>
  );
}
