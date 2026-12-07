import { AdminDashboard } from "@/components/admin-dashboard";
import { loadAllBots } from "@/server/bot-store";

export const dynamic = "force-dynamic";

export default function AdminPage() {
  const bots = loadAllBots();
  return <AdminDashboard initialBots={bots} />;
}
