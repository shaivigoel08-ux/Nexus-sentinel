import { describe, expect, it } from "vitest";
import { CalibrationVoiceAssistant, isSpeechSupported } from "@/air-command/voiceAssistant";

describe("CalibrationVoiceAssistant", () => {
  it("tracks enabled state, clamped volume, and last phrase cleanly", () => {
    const assistant = new CalibrationVoiceAssistant();
    expect(assistant.getState().enabled).toBe(false);
    assistant.setVolume(1.8);
    expect(assistant.getState().volume).toBe(1);
    assistant.setVolume(-0.5);
    expect(assistant.getState().volume).toBe(0);
    assistant.speak("Camera connection established.");
    expect(assistant.getState().lastPhrase).toBe("Camera connection established.");
    expect(typeof isSpeechSupported()).toBe("boolean");
  });
});
