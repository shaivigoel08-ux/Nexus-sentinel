import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";
export declare function resetAuthRateLimits(): void;
export declare function registerAuthRoutes(app: FastifyInstance, ctx: AppContext): void;
