import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import { loadSettings, type Settings } from "./config.js";
import type { AppContext } from "./context.js";
import { openDatabase, type SqliteDb } from "./db/sqlite.js";
import { SharedEventBus } from "./events/bus.js";
import { getDetector } from "./ml/isolationDetector.js";
import { registerAuthRoutes } from "./routes/auth.js";
import { registerNetworkRoutes } from "./routes/network.js";
import { registerOperationRoutes } from "./routes/operations.js";
import { registerThreatIntelRoutes } from "./routes/threatIntel.js";
import { registerVoiceRoutes } from "./routes/voice.js";
import { ensureSeeded, resetAndReseed } from "./seed.js";
import { attachDetectionEngineToEventBus } from "./services/detectionPipeline.js";
import { attachSoarPlaybooksToEventBus } from "./services/soarPlaybooks.js";
import { SimulationEngine } from "./simulation/engine.js";
import { AppHttpError } from "./types.js";
import { WebSocketGateway } from "./ws/gateway.js";

export interface BuiltApp {
  app: FastifyInstance;
  ctx: AppContext;
  wsGateway: WebSocketGateway;
  shutdown: () => Promise<void>;
}

export function buildApp(overrides?: Partial<Settings> & { seed?: number }): BuiltApp {
  const settings = { ...loadSettings(), ...overrides };
  const db: SqliteDb = openDatabase(settings.databasePath);
  const eventBus = new SharedEventBus();
  attachDetectionEngineToEventBus(db, eventBus);
  ensureSeeded(db, settings, overrides?.seed ?? 42, eventBus);
  attachSoarPlaybooksToEventBus(db, eventBus);

  const engine = new SimulationEngine(db, settings, eventBus, (d, s) => resetAndReseed(d, settings, s, eventBus));
  const ctx: AppContext = { settings, db, eventBus, engine };
  const wsGateway = new WebSocketGateway(eventBus);

  const app = Fastify({
    logger: false,
    bodyLimit: settings.maxRequestBytes,
  });

  // Allow empty JSON bodies cleanly on action endpoints such as POST /simulation/pause or /step
  app.removeContentTypeParser("application/json");
  app.addContentTypeParser("application/json", { parseAs: "string" }, (_req, body, done) => {
    const raw = typeof body === "string" ? body.trim() : "";
    if (!raw) {
      done(null, {});
      return;
    }
    try {
      done(null, JSON.parse(raw));
    } catch (err) {
      done(err as Error);
    }
  });

  app.register(cors, {
    origin: settings.allowedOrigins,
    credentials: true,
    methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Analyst-Token"],
  });

  app.addHook("onSend", async (_req, reply, payload) => {
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("X-Frame-Options", "DENY");
    reply.header("Referrer-Policy", "no-referrer");
    return payload;
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof AppHttpError) {
      return reply.code(err.statusCode).send({ detail: err.message });
    }
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    const message = status >= 500 && !settings.debug ? "Internal server error" : (err as Error).message;
    return reply.code(status).send({ detail: message });
  });

  app.get("/health", async () => ({
    status: "ok",
    app_name: settings.appName,
    version: settings.appVersion,
    environment: settings.environment,
    database: { connected: true, dialect: "sqlite-node24", path: settings.databasePath === ":memory:" ? ":memory:" : "local" },
    ml_model: {
      name: getDetector().modelName,
      version: getDetector().modelVersion,
      loaded: true,
    },
    simulation_status: engine.status().status,
    active_websockets: wsGateway.connectionCount,
    synthetic_environment: true,
  }));

  app.get("/api/v1/status", async () => ({
    status: "ok",
    synthetic_environment: true,
    analyst_auth_required: Boolean(settings.analystApiKey),
    environment: settings.environment,
    cors_allowed_origins: settings.allowedOrigins,
    api_version: "v1",
  }));

  registerAuthRoutes(app, ctx);
  registerNetworkRoutes(app, ctx);
  registerOperationRoutes(app, ctx);
  registerThreatIntelRoutes(app, ctx);
  registerVoiceRoutes(app, ctx);

  // Wire WebSocket upgrade on underlying Node HTTP server
  app.server.on("upgrade", (req, socket, head) => {
    wsGateway.handleUpgrade(req, socket, head);
  });

  const shutdown = async () => {
    engine.stopLoop();
    wsGateway.closeAll();
    await app.close();
    db.close();
  };

  return { app, ctx, wsGateway, shutdown };
}
