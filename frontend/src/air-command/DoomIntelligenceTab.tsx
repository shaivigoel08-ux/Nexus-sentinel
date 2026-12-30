"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, BellOff, Mic, MicOff, Send, Square, Trash2, Volume2, VolumeX } from "lucide-react";
import { useSentinel } from "@/contexts/SentinelContext";
import { API_BASE } from "@/services/api";
import type { NotificationItem } from "@/types/sentinel";
import { AudioLevelMonitor } from "./voice/AudioLevelMonitor";
import { HolographicAiCore } from "./voice/HolographicAiCore";
import { SharedCommandDispatcher } from "./voice/SharedCommandDispatcher";
import { SpeechOutputService } from "./voice/SpeechOutputService";
import { useProactiveIntelligence } from "./voice/useProactiveIntelligence";
import { parseVoiceCommand } from "./voice/VoiceIntentParser";
import { VoiceRecognitionService, isSpeechRecognitionSupported } from "./voice/VoiceRecognitionService";
import type {
  ConversationEntry,
  InputSource,
  PendingConfirmation,
  VoiceState,
} from "./voice/types";

const STATE_STYLES: Record<VoiceState, { label: string; cls: string }> = {
  IDLE: { label: "IDLE", cls: "border-cyan-500/35 text-cyan-200/80 bg-[#050d17]" },
  LISTENING: { label: "LISTENING", cls: "border-sky-400 text-sky-200 bg-sky-500/15" },
  PROCESSING: { label: "PROCESSING", cls: "border-blue-400 text-blue-200 bg-blue-500/15" },
  SPEAKING: { label: "SPEAKING", cls: "border-cyan-300 text-cyan-100 bg-cyan-500/20" },
  CONFIRMING: { label: "CONFIRMING", cls: "border-amber-400 text-amber-200 bg-amber-500/15" },
  ERROR: { label: "ERROR", cls: "border-red-500/70 text-red-200 bg-red-500/15" },
  DISABLED: { label: "STANDBY", cls: "border-slate-600 text-slate-400 bg-[#05080f]" },
};

function initialEntry(): ConversationEntry {
  return {
    id: "boot-msg",
    role: "assistant",
    text: "Always online. All telemetry links are standing by. Ask for a situation report, inspect critical incidents, or open any module.",
    source: "voice",
    timestamp: new Date().toISOString(),
  };
}

export function DoomIntelligenceTab({ lastInputSource }: { lastInputSource?: InputSource }) {
  const router = useRouter();
  const { analystToken, notifications } = useSentinel();

  const recRef = useRef(new VoiceRecognitionService());
  const ttsRef = useRef(new SpeechOutputService());
  const dispatcherRef = useRef(new SharedCommandDispatcher());
  const levelMonitorRef = useRef(new AudioLevelMonitor());
  const pendingRef = useRef<PendingConfirmation | null>(null);
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const autoTranscribeRef = useRef(true);
  const hasSpokenRef = useRef(false);
  const lastSpeechAtRef = useRef(0);
  const recStartedAtRef = useRef(0);

  const [useRecorderFallback, setUseRecorderFallback] = useState(false);
  const [recording, setRecording] = useState(false);
  const [autoTranscribe, setAutoTranscribe] = useState(true);
  const [voiceState, setVoiceState] = useState<VoiceState>("IDLE");
  const [audioLevel, setAudioLevel] = useState(0);
  const [taskLabel, setTaskLabel] = useState("Ready");
  const [micActive, setMicActive] = useState(false);
  const [muted, setMuted] = useState(false);
  const [proactiveEnabled, setProactiveEnabled] = useState(true);
  const [interim, setInterim] = useState("");
  const [textInput, setTextInput] = useState("");
  const [activeSource, setActiveSource] = useState<InputSource>(lastInputSource ?? "voice");
  const [ttsInfo, setTtsInfo] = useState<{ configured: boolean; voiceId?: string }>({ configured: false });
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmation | null>(null);
  const [history, setHistory] = useState<ConversationEntry[]>([initialEntry()]);

  useEffect(() => {
    pendingRef.current = pendingConfirm;
  }, [pendingConfirm]);

  useEffect(() => {
    autoTranscribeRef.current = autoTranscribe;
  }, [autoTranscribe]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [history, interim]);

  useEffect(() => {
    let mounted = true;
    ttsRef.current.setLevelListener((lvl) => {
      if (mounted) setAudioLevel(lvl);
    });
    ttsRef.current.checkBackendStatus().then((st) => {
      if (mounted) setTtsInfo({ configured: st.configured, voiceId: st.voiceId });
    });

    const rec = recRef.current;
    const tts = ttsRef.current;
    const levelMonitor = levelMonitorRef.current;
    return () => {
      mounted = false;
      rec.stop();
      tts.setLevelListener(null);
      tts.stop();
      levelMonitor.stop();
      if (mediaRecRef.current && mediaRecRef.current.state !== "inactive") {
        mediaRecRef.current.stop();
      }
      if (micStreamRef.current) {
        for (const t of micStreamRef.current.getTracks()) t.stop();
        micStreamRef.current = null;
      }
    };
  }, []);

  const pushEntry = useCallback(
    (entry: Omit<ConversationEntry, "id" | "timestamp">) => {
      setHistory((prev) => [
        ...prev.slice(-19),
        {
          ...entry,
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          timestamp: new Date().toISOString(),
        },
      ]);
    },
    [],
  );

  // Real opt-in proactive intelligence fed strictly from live WebSocket notifications
  const handleProactiveAlert = useCallback(
    (item: NotificationItem) => {
      const msg = dispatcherRef.current.personality.proactiveAlert(item.title, item.severity);
      setTaskLabel("Proactive Alert");
      pushEntry({ role: "assistant", text: msg, source: "manual" });
      if (!muted && voiceState === "IDLE") {
        setVoiceState("SPEAKING");
        void ttsRef.current.speak(msg).then(() => {
          setVoiceState((cur) => (cur === "SPEAKING" ? "IDLE" : cur));
        });
      }
    },
    [muted, pushEntry, voiceState],
  );
  useProactiveIntelligence(proactiveEnabled, notifications, handleProactiveAlert);

  const handleUtterance = useCallback(
    async (rawText: string, source: InputSource = "voice") => {
      const text = rawText.trim();
      if (!text) return;
      setInterim("");
      setErrorMsg(null);
      setActiveSource(source);
      pushEntry({ role: "user", text, source });

      // Interrupt any active speech as soon as a new user directive arrives
      ttsRef.current.stop();

      const ctx = dispatcherRef.current.context;
      const parsed = parseVoiceCommand(text, {
        lastIntent: ctx.lastIntent,
        awaitingConfirmation: Boolean(pendingRef.current),
        awaitingEntityChoice: ctx.awaitingEntityChoice,
        hasTrackedEntities: ctx.lastEntities.length > 0,
      });

      if (parsed.intent === "confirm_yes" && pendingRef.current) {
        const toRun = pendingRef.current.intent;
        setPendingConfirm(null);
        setVoiceState("PROCESSING");
        setTaskLabel("Executing");
        const res = await dispatcherRef.current.execute(
          toRun,
          source,
          { navigate: (href) => router.push(href), analystToken },
          true,
        );
        setTaskLabel(res.taskLabel ?? "Complete");
        setVoiceState("SPEAKING");
        const out = await ttsRef.current.speak(res.spokenText);
        pushEntry({ role: "assistant", text: res.spokenText, source, intent: res.intent, ttsProvider: out.provider });
        setVoiceState(micActive ? "LISTENING" : "IDLE");
        return;
      }

      if (parsed.intent === "confirm_no" && pendingRef.current) {
        setPendingConfirm(null);
        const msg = dispatcherRef.current.personality.cancelled();
        setTaskLabel("Cancelled");
        const out = await ttsRef.current.speak(msg);
        pushEntry({ role: "assistant", text: msg, source, intent: "cancel", ttsProvider: out.provider });
        setVoiceState(micActive ? "LISTENING" : "IDLE");
        return;
      }

      if (parsed.intent === "stop_listening") {
        recRef.current.stop();
        levelMonitorRef.current.stop();
        setMicActive(false);
        const msg = dispatcherRef.current.personality.standby();
        setTaskLabel("Standby");
        const out = await ttsRef.current.speak(msg);
        pushEntry({ role: "assistant", text: msg, source, intent: "stop_listening", ttsProvider: out.provider });
        setVoiceState("DISABLED");
        return;
      }

      setVoiceState("PROCESSING");
      setTaskLabel("Analyzing");
      const res = await dispatcherRef.current.execute(
        parsed,
        source,
        { navigate: (href) => router.push(href), analystToken },
        false,
      );
      if (res.taskLabel) setTaskLabel(res.taskLabel);

      if (res.requiresConfirmation) {
        setPendingConfirm(res.requiresConfirmation);
        setVoiceState("CONFIRMING");
        const out = await ttsRef.current.speak(res.spokenText);
        pushEntry({ role: "assistant", text: res.spokenText, source, intent: res.intent, ttsProvider: out.provider });
        return;
      }

      setVoiceState(res.ok ? "SPEAKING" : "ERROR");
      const out = res.spokenText ? await ttsRef.current.speak(res.spokenText) : { provider: "text_only" as const };
      if (res.spokenText) {
        pushEntry({ role: "assistant", text: res.spokenText, source, intent: res.intent, ttsProvider: out.provider });
      }
      setVoiceState(micActive ? "LISTENING" : "IDLE");
    },
    [analystToken, micActive, pushEntry, router],
  );

  const stopRecorderAndTranscribe = useCallback(async () => {
    const rec = mediaRecRef.current;
    if (!rec || rec.state === "inactive") return;
    setRecording(false);
    setMicActive(false);
    levelMonitorRef.current.stop();
    setAudioLevel(0);
    setVoiceState("PROCESSING");
    setTaskLabel("Transcribing");
    rec.stop();
  }, []);

  const startRecorderFallback = useCallback(async () => {
    setErrorMsg(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setErrorMsg("Microphone recording is unavailable in this browser.");
      setVoiceState("ERROR");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;
      hasSpokenRef.current = false;
      recStartedAtRef.current = Date.now();
      lastSpeechAtRef.current = Date.now();

      chunksRef.current = [];
      const mimeType = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "audio/mp4";
      const rec = new MediaRecorder(stream, { mimeType });
      mediaRecRef.current = rec;

      levelMonitorRef.current.startFromStream(stream, (lvl) => {
        setAudioLevel(lvl);
        if (!autoTranscribeRef.current || rec.state === "inactive") return;
        const now = Date.now();
        // Detect real speech energy above ambient floor
        if (lvl > 0.09) {
          hasSpokenRef.current = true;
          lastSpeechAtRef.current = now;
        }
        // Auto-stop & transcribe after ~1.4s of silence following speech, or 15s max clip
        const silenceMs = now - lastSpeechAtRef.current;
        const elapsedMs = now - recStartedAtRef.current;
        if ((hasSpokenRef.current && silenceMs >= 1400) || elapsedMs >= 15_000) {
          setRecording(false);
          setMicActive(false);
          levelMonitorRef.current.stop();
          setAudioLevel(0);
          setVoiceState("PROCESSING");
          setTaskLabel("Auto-Transcribing");
          rec.stop();
        }
      });

      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      rec.onstop = async () => {
        levelMonitorRef.current.stop();
        setAudioLevel(0);
        if (micStreamRef.current) {
          for (const t of micStreamRef.current.getTracks()) t.stop();
          micStreamRef.current = null;
        }
        const blob = new Blob(chunksRef.current, { type: mimeType });
        chunksRef.current = [];
        if (blob.size < 256) {
          setVoiceState("IDLE");
          setTaskLabel("Ready");
          return;
        }
        try {
          const buf = await blob.arrayBuffer();
          let binary = "";
          const bytes = new Uint8Array(buf);
          for (let i = 0; i < bytes.byteLength; i += 1) {
            binary += String.fromCharCode(bytes[i]);
          }
          const audioBase64 = btoa(binary);
          const res = await fetch(`${API_BASE.replace(/\/+$/, "")}/voice/stt`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ audio_base64: audioBase64, mime_type: mimeType }),
          });
          if (!res.ok) {
            const errBody = (await res.json().catch(() => ({}))) as { detail?: string };
            throw new Error(errBody.detail || `Transcription failed (HTTP ${res.status}).`);
          }
          const data = (await res.json()) as { text?: string };
          if (data.text?.trim()) {
            await handleUtterance(data.text.trim(), "voice");
          } else {
            setErrorMsg("No speech detected. Please speak clearly and try again.");
            setTaskLabel("No Speech");
            setVoiceState("IDLE");
          }
        } catch (err) {
          setErrorMsg(err instanceof Error ? err.message : "Failed to transcribe audio.");
          setTaskLabel("STT Error");
          setVoiceState("ERROR");
        }
      };

      rec.start();
      setRecording(true);
      setMicActive(true);
      setTaskLabel("Listening");
      setVoiceState("LISTENING");
    } catch (err) {
      setErrorMsg(err instanceof DOMException && err.name === "NotAllowedError"
        ? "Microphone permission denied."
        : "Unable to access microphone.");
      setTaskLabel("Mic Denied");
      setVoiceState("ERROR");
    }
  }, [handleUtterance]);

  const toggleMic = () => {
    setErrorMsg(null);
    if (useRecorderFallback || !isSpeechRecognitionSupported()) {
      if (recording) {
        void stopRecorderAndTranscribe();
      } else {
        void startRecorderFallback();
      }
      return;
    }

    if (micActive) {
      recRef.current.stop();
      setMicActive(false);
      setInterim("");
      setTaskLabel("Ready");
      setVoiceState("IDLE");
      return;
    }

    const res = recRef.current.start({
      onStateChange: (active) => {
        setMicActive(active);
        setVoiceState(active ? "LISTENING" : "IDLE");
        setTaskLabel(active ? "Listening" : "Ready");
      },
      onInterim: (txt) => setInterim(txt),
      onFinal: (txt) => {
        void handleUtterance(txt, "voice");
      },
      onError: (err) => {
        if (err.toLowerCase().includes("blocked") || err.toLowerCase().includes("network")) {
          recRef.current.stop();
          setUseRecorderFallback(true);
          setErrorMsg(null);
          void startRecorderFallback();
          return;
        }
        setErrorMsg(err);
        setVoiceState("ERROR");
      },
    });
    if (!res.ok) {
      setUseRecorderFallback(true);
      void startRecorderFallback();
    }
  };

  const interruptAudio = () => {
    ttsRef.current.stop();
    setAudioLevel(0);
    setTaskLabel("Interrupted");
    setVoiceState(micActive ? "LISTENING" : "IDLE");
  };

  const clearConversation = () => {
    dispatcherRef.current.resetContext();
    setPendingConfirm(null);
    setErrorMsg(null);
    setTaskLabel("Ready");
    setHistory([initialEntry()]);
  };

  const st = STATE_STYLES[voiceState];

  return (
    <div className="space-y-2.5 text-[10px]">
      {/* Holographic AI Core Stage (Option A: Electric Cyan & Blue) */}
      <div className="relative overflow-hidden border border-cyan-500/30 bg-[radial-gradient(circle_at_center,#061a2e_0%,#030a14_62%,#02050a_100%)] p-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[8px] font-bold tracking-[0.18em] text-cyan-300/90">
            DOOM // NEURAL CORE
          </span>
          <span className={`border px-1.5 py-0.5 text-[8px] font-bold uppercase ${st.cls}`}>
            {st.label}
          </span>
        </div>

        <div className="my-1 flex flex-col items-center justify-center">
          <HolographicAiCore state={voiceState} audioLevel={audioLevel} size={112} />
          <p className="mt-0.5 font-mono text-[9px] tracking-[0.12em] text-cyan-200">
            {taskLabel.toUpperCase()}
          </p>
          <p className="text-[8px] text-slate-400">
            {ttsInfo.configured ? "ElevenLabs Ready" : "Browser Speech"} · Src: {activeSource.toUpperCase()}
          </p>
        </div>
      </div>

      {/* Primary Controls */}
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={toggleMic}
          className={`inline-flex flex-1 items-center justify-center gap-1.5 border py-1.5 font-bold uppercase tracking-[0.08em] transition-colors ${
            micActive
              ? "border-red-500/70 bg-red-500/15 text-red-200"
              : "border-cyan-400/70 bg-cyan-500/12 text-cyan-200 hover:bg-cyan-500/20"
          }`}
        >
          {micActive ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
          {recording
            ? autoTranscribe
              ? "Listening (Auto)"
              : "Stop & Transcribe"
            : micActive
              ? "Stop Mic"
              : autoTranscribe
                ? "Speak (Auto)"
                : "Push to Talk"}
        </button>

        <button
          type="button"
          onClick={() => setAutoTranscribe((v) => !v)}
          className={`border px-1.5 py-1.5 font-mono text-[8px] font-bold uppercase ${
            autoTranscribe
              ? "border-cyan-400/60 bg-cyan-500/15 text-cyan-200"
              : "border-slate-700 bg-[#05080f] text-slate-500"
          }`}
          title={autoTranscribe ? "Auto-transcribe on pause: ON" : "Auto-transcribe on pause: OFF (manual stop)"}
        >
          AUTO
        </button>

        <button
          type="button"
          onClick={() => {
            const next = !muted;
            setMuted(next);
            ttsRef.current.setMuted(next);
          }}
          className="border border-cyan-500/25 bg-[#050d17] p-1.5 text-cyan-200 hover:border-cyan-400"
          title={muted ? "Unmute responses" : "Mute responses"}
        >
          {muted ? <VolumeX className="h-3.5 w-3.5 text-slate-400" /> : <Volume2 className="h-3.5 w-3.5 text-cyan-300" />}
        </button>

        <button
          type="button"
          onClick={interruptAudio}
          className="border border-cyan-500/25 bg-[#050d17] p-1.5 text-slate-300 hover:border-red-400 hover:text-red-200"
          title="Interrupt speech output"
        >
          <Square className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => setProactiveEnabled((v) => !v)}
          className={`border p-1.5 ${
            proactiveEnabled
              ? "border-cyan-400/50 bg-cyan-500/10 text-cyan-300"
              : "border-slate-700 bg-[#05080f] text-slate-500"
          }`}
          title={proactiveEnabled ? "Proactive critical alerts ON" : "Proactive critical alerts OFF"}
        >
          {proactiveEnabled ? <Bell className="h-3.5 w-3.5" /> : <BellOff className="h-3.5 w-3.5" />}
        </button>

        <button
          type="button"
          onClick={clearConversation}
          className="border border-cyan-500/25 bg-[#050d17] p-1.5 text-slate-400 hover:border-cyan-400 hover:text-cyan-200"
          title="Clear conversation and context"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {errorMsg && (
        <p className="border border-red-500/50 bg-red-500/10 p-1.5 text-[9px] text-red-200">
          {errorMsg}
        </p>
      )}

      {/* Confirmation Banner */}
      {pendingConfirm && (
        <div className="border border-amber-400/70 bg-amber-500/12 p-2 text-[9px]">
          <p className="font-semibold text-amber-200">{pendingConfirm.prompt}</p>
          <div className="mt-1.5 flex gap-1.5">
            <button
              type="button"
              onClick={() => void handleUtterance("yes", "manual")}
              className="flex-1 border border-cyan-400 bg-cyan-500/20 py-1 font-bold text-cyan-100"
            >
              Confirm
            </button>
            <button
              type="button"
              onClick={() => void handleUtterance("cancel", "manual")}
              className="flex-1 border border-red-500/60 bg-red-500/15 py-1 font-bold text-red-200"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Live Interim Transcript */}
      {interim && (
        <div className="border border-sky-400/40 bg-sky-950/40 px-2 py-1 text-[9px] italic text-sky-200">
          “{interim}”
        </div>
      )}

      {/* Conversation History */}
      <div className="max-h-[150px] space-y-1.5 overflow-y-auto border border-cyan-500/20 bg-[#030912] p-2">
        {history.map((h) => (
          <div key={h.id} className={h.role === "user" ? "text-right" : "text-left"}>
            <span
              className={`inline-block max-w-[92%] border px-2 py-1 text-[9px] leading-snug ${
                h.role === "user"
                  ? "border-sky-500/40 bg-sky-950/50 text-sky-100"
                  : "border-cyan-500/20 bg-[#061321] text-slate-200"
              }`}
            >
              {h.text}
              {h.ttsProvider && h.ttsProvider !== "text_only" && (
                <span className="ml-1 font-mono text-[7px] uppercase text-cyan-400/70">
                  [{h.ttsProvider === "elevenlabs" ? "EL" : "WEB"}]
                </span>
              )}
            </span>
          </div>
        ))}
        <div ref={scrollEndRef} />
      </div>

      {/* Quick Command Chips */}
      <div className="flex flex-wrap gap-1">
        {[
          { label: "Status", cmd: "Give me a situation report" },
          { label: "Critical", cmd: "Anything suspicious?" },
          { label: "Topology", cmd: "Show me the network topology" },
          { label: "Risk", cmd: "Analyze the network risk" },
          { label: "Detections", cmd: "Show the latest detections" },
          { label: "Telemetry", cmd: "Summarize today's telemetry" },
        ].map((item) => (
          <button
            key={item.label}
            type="button"
            onClick={() => void handleUtterance(item.cmd, "manual")}
            className="border border-cyan-500/25 bg-[#050d17] px-1.5 py-0.5 font-mono text-[8px] uppercase text-cyan-200/80 transition-colors hover:border-cyan-400 hover:text-cyan-100"
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Text Command Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!textInput.trim()) return;
          const q = textInput;
          setTextInput("");
          void handleUtterance(q, "manual");
        }}
        className="flex gap-1.5"
      >
        <input
          value={textInput}
          onChange={(e) => setTextInput(e.target.value)}
          placeholder="Ask Doom: status, incidents, inspect node..."
          className="min-w-0 flex-1 border border-cyan-500/25 bg-[#030912] px-2 py-1 text-[10px] text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
        />
        <button
          type="submit"
          className="border border-cyan-400/60 bg-cyan-500/15 px-2.5 text-cyan-200 hover:bg-cyan-500/25"
          aria-label="Send command"
        >
          <Send className="h-3.5 w-3.5" />
        </button>
      </form>
    </div>
  );
}
