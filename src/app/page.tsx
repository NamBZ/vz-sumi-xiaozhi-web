import { SimChat } from "@/components/sim-chat";
import { BOT_IDS } from "@/lib/xiaozhi-types";
import { loadAllBots, toPublicBot } from "@/server/bot-store";

export const dynamic = "force-dynamic";

export default function HomePage() {
  const all = loadAllBots();
  const publicBots = BOT_IDS.map((id) => toPublicBot(all[id]));
  return <SimChat bots={publicBots} />;
}
