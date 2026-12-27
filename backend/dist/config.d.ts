export interface Settings {
    appName: string;
    appVersion: string;
    environment: string;
    debug: boolean;
    host: string;
    port: number;
    databasePath: string;
    analystApiKey: string;
    allowedOrigins: string[];
    simulationTickSeconds: number;
    rateLimitRequests: number;
    rateLimitWindowSeconds: number;
    maxRequestBytes: number;
    llmEnabled: boolean;
    openaiApiKey: string;
    openaiModel: string;
}
export declare function loadSettings(): Settings;
