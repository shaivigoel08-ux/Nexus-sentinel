export interface Settings {
    appName: string;
    appVersion: string;
    environment: string;
    debug: boolean;
    host: string;
    port: number;
    databasePath: string;
    operatorId: string;
    analystApiKey: string;
    allowedOrigins: string[];
    simulationTickSeconds: number;
    rateLimitRequests: number;
    rateLimitWindowSeconds: number;
    maxRequestBytes: number;
    llmEnabled: boolean;
    openaiApiKey: string;
    openaiModel: string;
    elevenlabsApiKey: string;
    elevenlabsVoiceId: string;
    elevenlabsModelId: string;
    supabaseUrl: string;
    supabasePublishableKey: string;
    supabaseSecretKey: string;
}
export declare function loadSettings(): Settings;
