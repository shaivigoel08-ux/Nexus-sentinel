import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";
export declare function resetVoiceRateLimits(): void;
export declare function registerVoiceRoutes(app: FastifyInstance, ctx: AppContext): void;
