import { type FastifyInstance } from "fastify";
import { type Settings } from "./config.js";
import type { AppContext } from "./context.js";
import { WebSocketGateway } from "./ws/gateway.js";
export interface BuiltApp {
    app: FastifyInstance;
    ctx: AppContext;
    wsGateway: WebSocketGateway;
    shutdown: () => Promise<void>;
}
export declare function buildApp(overrides?: Partial<Settings> & {
    seed?: number;
}): BuiltApp;
