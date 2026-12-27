import { buildApp } from "./app.js";
async function main() {
    const { app, ctx, shutdown } = buildApp();
    await app.listen({ host: ctx.settings.host, port: ctx.settings.port });
    console.log(JSON.stringify({
        timestamp: new Date().toISOString(),
        level: "INFO",
        event: "application_started",
        runtime: "node-typescript",
        url: `http://${ctx.settings.host}:${ctx.settings.port}`,
        database: ctx.settings.databasePath,
        analyst_auth_required: Boolean(ctx.settings.analystApiKey),
        synthetic_environment: true,
    }));
    const stop = async () => {
        await shutdown();
        process.exit(0);
    };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
}
main().catch((err) => {
    console.error(err);
    process.exit(1);
});
