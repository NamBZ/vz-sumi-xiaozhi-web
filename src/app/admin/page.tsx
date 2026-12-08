import type { Metadata } from "next";
import { AdminDashboard } from "@/components/admin-dashboard";
import { loadAllBots } from "@/server/bot-store";
import { loadSeoConfig } from "@/server/seo-store";
import { loadHealthState, loadTelegramConfig } from "@/server/telegram-store";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Admin",
  robots: {
    index: false,
    follow: false,
  },
};

export default function AdminPage() {
  const bots = loadAllBots();
  const seo = loadSeoConfig();
  const telegram = loadTelegramConfig();
  const health = loadHealthState();
  return (
    <AdminDashboard
      initialBots={bots}
      initialSeo={seo}
      initialTelegram={telegram}
      initialHealth={health}
    />
  );
}
