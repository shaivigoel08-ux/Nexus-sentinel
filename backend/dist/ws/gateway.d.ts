import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import type { SharedEventBus } from "../events/bus.js";
export declare class WebSocketGateway {
    private wss;
    private unsubscribeBus;
    constructor(eventBus: SharedEventBus);
    handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void;
    get connectionCount(): number;
    closeAll(): void;
}
