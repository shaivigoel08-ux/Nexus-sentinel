export type VoiceState =
  | "IDLE"
  | "LISTENING"
  | "PROCESSING"
  | "SPEAKING"
  | "CONFIRMING"
  | "ERROR"
  | "DISABLED";

export type InputSource = "voice" | "gesture" | "manual";

export type VoiceIntentId =
  | "wake"
  | "greeting"
  | "listen"
  | "stop_listening"
  | "cancel"
  | "confirm_yes"
  | "confirm_no"
  | "navigate"
  | "system_status"
  | "critical_incidents"
  | "latest_detections"
  | "analyze_risk"
  | "telemetry_summary"
  | "inspect_node"
  | "select_entity"
  | "start_simulation"
  | "stop_simulation"
  | "ml_status"
  | "pending_approvals"
  | "ambiguous"
  | "unknown";

export interface ParsedIntent {
  intent: VoiceIntentId;
  targetHref?: string;
  targetLabel?: string;
  entityQuery?: string;
  requiresConfirmation: boolean;
  confidence: number;
  rawText: string;
  clarification?: string;
}

export interface ConversationEntry {
  id: string;
  role: "user" | "assistant" | "system";
  text: string;
  source: InputSource;
  timestamp: string;
  intent?: VoiceIntentId;
  ttsProvider?: "elevenlabs" | "browser" | "text_only";
}

export interface PendingConfirmation {
  intent: ParsedIntent;
  prompt: string;
  createdAt: number;
}

export interface CommandResult {
  ok: boolean;
  spokenText: string;
  navigateTo?: string;
  intent: VoiceIntentId;
  source: InputSource;
  requiresConfirmation?: PendingConfirmation;
  taskLabel?: string;
}
