import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import type { SharedEventBus } from "../events/bus.js";
import { utcNowIso } from "../utils/security.js";

export class WebSocketGateway {
  private wss: WebSocketServer;
  private unsubscribeBus: () => void;

  constructor(eventBus: SharedEventBus) {
    this.wss = new WebSocketServer({ noServer: true });

    this.wss.on("connection", (ws: WebSocket) => {
      ws.send(
        JSON.stringify({
          type: "connection",
          channel: "system",
          timestamp: utcNowIso(),
          data: { message: "Connected to NEXUS SENTINEL TypeScript live stream" },
        }),
      );

      ws.on("message", (raw: Buffer) => {
        try {
          const msg = JSON.parse(raw.toString("utf8")) as { type?: string };
          if (msg.type === "ping") {
            ws.send(JSON.stringify({ type: "pong", timestamp: utcNowIso() }));
          }
        } catch {
          // Ignore malformed client frames
        }
      });
    });

    this.unsubscribeBus = eventBus.subscribe((ev) => {
      const frame = JSON.stringify({
        type: ev.event_type,
        channel: ev.channel,
        timestamp: ev.timestamp,
        data: ev.payload,
      });
      for (const client of this.wss.clients) {
        if (client.readyState === WebSocket.OPEN) {
          client.send(frame);
        }
      }
    });
  }

  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    const pathname = (req.url ?? "/").split("?")[0];
    if (pathname !== "/ws") {
      socket.destroy();
      return;
    }
    this.wss.handleUpgrade(req, socket, head, (ws) => {
      this.wss.emit("connection", ws, req);
    });
  }

  get connectionCount(): number {
    return this.wss.clients.size;
  }

  closeAll(): void {
    this.unsubscribeBus();
    for (const client of this.wss.clients) {
      client.close();
    }
    this.wss.close();
  }
}
