import type { VoiceIntentId } from "./types";

export interface TrackedEntity {
  kind: "incident" | "node";
  id: string;
  label: string;
  nodeCode?: string;
  severity?: string;
  href?: string;
}

/**
 * Maintains short-lived multi-turn session context so follow-ups like
 * "Zoom into the critical node" -> "The first one" resolve to real backend entities.
 */
export class ConversationContextManager {
  lastIntent: VoiceIntentId | null = null;
  lastRoute: string | null = null;
  lastEntities: TrackedEntity[] = [];
  awaitingEntityChoice = false;
  pendingChoiceKind: "incident" | "node" | null = null;

  recordIntent(intent: VoiceIntentId, route?: string) {
    if (intent !== "ambiguous" && intent !== "unknown") {
      this.lastIntent = intent;
    }
    if (route) {
      this.lastRoute = route;
    }
  }

  recordEntities(entities: TrackedEntity[]) {
    this.lastEntities = entities.slice(0, 6);
    this.awaitingEntityChoice = false;
    this.pendingChoiceKind = null;
  }

  askWhichEntity(kind: "incident" | "node") {
    this.awaitingEntityChoice = true;
    this.pendingChoiceKind = kind;
  }

  clearChoice() {
    this.awaitingEntityChoice = false;
    this.pendingChoiceKind = null;
  }

  /**
   * Resolves ordinal references ("first", "second", "third", "last") or explicit node codes.
   */
  resolveOrdinal(text: string): TrackedEntity | null {
    if (this.lastEntities.length === 0) return null;
    const t = text.toLowerCase();

    // Direct match on node code or label
    const byCode = this.lastEntities.find(
      (e) =>
        (e.nodeCode && t.includes(e.nodeCode.toLowerCase())) ||
        t.includes(e.id.toLowerCase()),
    );
    if (byCode) return byCode;

    if (/\b(first|1st|one|top|primary)\b/.test(t)) return this.lastEntities[0] ?? null;
    if (/\b(second|2nd|two)\b/.test(t)) return this.lastEntities[1] ?? null;
    if (/\b(third|3rd|three)\b/.test(t)) return this.lastEntities[2] ?? null;
    if (/\b(fourth|4th|four)\b/.test(t)) return this.lastEntities[3] ?? null;
    if (/\b(last|final)\b/.test(t)) return this.lastEntities[this.lastEntities.length - 1] ?? null;

    return null;
  }

  reset() {
    this.lastIntent = null;
    this.lastRoute = null;
    this.lastEntities = [];
    this.awaitingEntityChoice = false;
    this.pendingChoiceKind = null;
  }
}
