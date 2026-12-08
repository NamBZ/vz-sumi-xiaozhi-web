import type { Metadata } from "next";
import { AdminDashboard } from "@/components/admin-dashboard";
import { loadAllBots } from "@/server/bot-store";
import { loadSeoConfig } from "@/server/seo-store";
import { buildAdminStatsPayload } from "@/server/stats-service";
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
  const stats = buildAdminStatsPayload();
  return (
    <AdminDashboard
      initialBots={bots}
      initialSeo={seo}
      initialTelegram={telegram}
      initialHealth={health}
      initialStats={stats}
    />
  );
}
