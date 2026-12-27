import { WebSocket, WebSocketServer } from "ws";
import { utcNowIso } from "../utils/security.js";
export class WebSocketGateway {
    wss;
    unsubscribeBus;
    constructor(eventBus) {
        this.wss = new WebSocketServer({ noServer: true });
        this.wss.on("connection", (ws) => {
            ws.send(JSON.stringify({
                type: "connection",
                channel: "system",
                timestamp: utcNowIso(),
                data: { message: "Connected to NEXUS SENTINEL TypeScript live stream" },
            }));
            ws.on("message", (raw) => {
                try {
                    const msg = JSON.parse(raw.toString("utf8"));
                    if (msg.type === "ping") {
                        ws.send(JSON.stringify({ type: "pong", timestamp: utcNowIso() }));
                    }
                }
                catch {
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
    handleUpgrade(req, socket, head) {
        const pathname = (req.url ?? "/").split("?")[0];
        if (pathname !== "/ws") {
            socket.destroy();
            return;
        }
        this.wss.handleUpgrade(req, socket, head, (ws) => {
            this.wss.emit("connection", ws, req);
        });
    }
    get connectionCount() {
        return this.wss.clients.size;
    }
    closeAll() {
        this.unsubscribeBus();
        for (const client of this.wss.clients) {
            client.close();
        }
        this.wss.close();
    }
}
