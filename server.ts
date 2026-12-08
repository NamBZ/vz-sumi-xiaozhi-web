import { createServer } from "node:http";
import next from "next";
import { WebSocketServer } from "ws";
import { startHealthMonitorScheduler } from "./src/server/health-monitor";
import { extractClientIp } from "./src/server/rate-limiter";
import { XiaozhiBridgeSession } from "./src/server/xiaozhi-bridge";

const dev = !process.argv.includes("--prod") && process.env.NODE_ENV !== "production";
const hostname = process.env.HOST || "localhost";
const port = Number.parseInt(process.env.PORT || "3000", 10);

const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();

app.prepare().then(() => {
  const upgradeHandler = app.getUpgradeHandler();
  const wss = new WebSocketServer({ noServer: true });

  wss.on("connection", (ws, req) => {
    new XiaozhiBridgeSession(ws, extractClientIp(req));
  });

  const server = createServer((req, res) => {
    handle(req, res);
  });

  server.on("upgrade", (req, socket, head) => {
    const host = req.headers.host || `${hostname}:${port}`;
    const pathname = new URL(req.url || "/", `http://${host}`).pathname;

    if (pathname === "/ws/xiaozhi") {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit("connection", ws, req);
      });
    } else {
      upgradeHandler(req, socket, head);
    }
  });

  server.listen(port, hostname, () => {
    console.log(
      `> XiaoZhi Web ready on http://${hostname}:${port} (${dev ? "dev" : "prod"})`
    );
    console.log(`> WebSocket bridge mounted at ws://${hostname}:${port}/ws/xiaozhi`);
    startHealthMonitorScheduler();
  });
});
