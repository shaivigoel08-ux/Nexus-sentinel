"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Fingerprint,
  Mic,
  MicOff,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { AudioLevelMonitor } from "@/air-command/voice/AudioLevelMonitor";
import { SpeechOutputService } from "@/air-command/voice/SpeechOutputService";
import {
  VoiceRecognitionService,
  isSpeechRecognitionSupported,
} from "@/air-command/voice/VoiceRecognitionService";
import { useSentinel } from "@/contexts/SentinelContext";
import { API_BASE } from "@/services/api";

const VERIFICATION_STAGES = [
  "IDENTIFYING OPERATOR",
  "VERIFYING CREDENTIALS",
  "VALIDATING SECURITY CLEARANCE",
  "ESTABLISHING SECURE SESSION",
  "AUTHORIZATION COMPLETE",
] as const;

const NATO_MAP: Record<string, string> = {
  alpha: "A", bravo: "B", charlie: "C", delta: "D", echo: "E",
  foxtrot: "F", golf: "G", hotel: "H", india: "I", juliett: "J", juliet: "J",
  kilo: "K", lima: "L", mike: "M", november: "N", oscar: "O",
  papa: "P", quebec: "Q", romeo: "R", sierra: "S", tango: "T",
  uniform: "U", victor: "V", whiskey: "W", xray: "X", "x-ray": "X",
  yankee: "Y", zulu: "Z",
  zero: "0", one: "1", two: "2", three: "3", four: "4",
  five: "5", six: "6", seven: "7", eight: "8", nine: "9",
  dash: "-", hyphen: "-", underscore: "_",
};

/** Converts spoken code dictation ("alpha seven dash two") into compact code text. */
export function normalizeSpokenAccessCode(raw: string): string {
  const tokens = raw
    .trim()
    .toLowerCase()
    .replace(/[.,!?]+/g, "")
    .split(/\s+/)
    .filter(Boolean);
  return tokens
    .map((tok) => NATO_MAP[tok] ?? tok.toUpperCase())
    .join("");
}

interface AuthVerifyResponse {
  verified: boolean;
  operator: string;
  role: string;
  mode: "token_required" | "local_sandbox";
  clearance: string;
  session_id: string;
  checked_at: string;
}

interface OperatorAuthTerminalProps {
  onAuthorized: () => void;
  soundEnabled?: boolean;
}

/**
 * Production voice-enabled Operator Authorization Terminal.
 * - Independent SpeechRecognition + live waveform for Operator Name & Secret Access Code
 * - Masked code input + manual confirmation before submit (never auto-submits from voice)
 * - Real server-side verification via POST /api/v1/auth/verify (zero hardcoded creds)
 * - Never stores passwords/codes in localStorage or console logs
 */
export function OperatorAuthTerminal({ onAuthorized, soundEnabled = true }: OperatorAuthTerminalProps) {
  const { setAnalystActor, setAnalystToken } = useSentinel();

  const [operatorName, setOperatorName] = useState("");
  const [accessCode, setAccessCode] = useState("");
  const [showCode, setShowCode] = useState(false);
  const [activeMicField, setActiveMicField] = useState<"name" | "code" | null>(null);
  const [audioLevel, setAudioLevel] = useState(0);
  const [voiceStatus, setVoiceStatus] = useState<string | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const [authRequired, setAuthRequired] = useState<boolean | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [stageIdx, setStageIdx] = useState(-1);
  const [authError, setAuthError] = useState<string | null>(null);
  const [verifiedData, setVerifiedData] = useState<AuthVerifyResponse | null>(null);

  const nameRecRef = useRef(new VoiceRecognitionService());
  const codeRecRef = useRef(new VoiceRecognitionService());
  const levelRef = useRef(new AudioLevelMonitor());
  const micStreamRef = useRef<MediaStream | null>(null);
  const ttsRef = useRef<SpeechOutputService | null>(null);

  const stopMicHardware = useCallback(() => {
    nameRecRef.current.stop();
    codeRecRef.current.stop();
    levelRef.current.stop();
    if (micStreamRef.current) {
      for (const t of micStreamRef.current.getTracks()) t.stop();
      micStreamRef.current = null;
    }
    setActiveMicField(null);
    setAudioLevel(0);
  }, []);

  // Probe real backend auth mode & greet operator
  useEffect(() => {
    let mounted = true;
    const base = API_BASE.replace(/\/+$/, "");
    fetch(`${base}/auth/status`, { headers: { Accept: "application/json" } })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { auth_required?: boolean } | null) => {
        if (mounted && d) setAuthRequired(Boolean(d.auth_required));
      })
      .catch(() => {
        if (mounted) setAuthRequired(null);
      });

    if (soundEnabled) {
      const tts = new SpeechOutputService();
      ttsRef.current = tts;
      void tts.speak("Welcome to Nexus Sentinel. Please identify yourself, Operator.");
    }

    const nameRec = nameRecRef.current;
    const codeRec = codeRecRef.current;
    const levelMon = levelRef.current;
    return () => {
      mounted = false;
      nameRec.stop();
      codeRec.stop();
      levelMon.stop();
      ttsRef.current?.stop();
      if (micStreamRef.current) {
        for (const t of micStreamRef.current.getTracks()) t.stop();
        micStreamRef.current = null;
      }
    };
  }, [soundEnabled]);

  const startFieldMic = useCallback(
    async (field: "name" | "code") => {
      setVoiceError(null);
      if (activeMicField === field) {
        stopMicHardware();
        setVoiceStatus(null);
        return;
      }
      stopMicHardware();

      if (!isSpeechRecognitionSupported()) {
        setVoiceError("Speech recognition unavailable in this browser. Use manual typing.");
        return;
      }

      if (soundEnabled && field === "code") {
        ttsRef.current?.stop();
        void ttsRef.current?.speak("Please provide your authorization code.");
      }

      // Live waveform monitor from microphone stream
      try {
        if (navigator.mediaDevices?.getUserMedia) {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          micStreamRef.current = stream;
          levelRef.current.startFromStream(stream, (lvl) => setAudioLevel(lvl));
        }
      } catch (err) {
        setVoiceError(
          err instanceof DOMException && err.name === "NotAllowedError"
            ? "Microphone permission denied. Type manually or enable mic access."
            : "Unable to access microphone.",
        );
        return;
      }

      const service = field === "name" ? nameRecRef.current : codeRecRef.current;
      setActiveMicField(field);
      setVoiceStatus(field === "name" ? "Listening for operator name..." : "Listening for access code...");

      const started = service.start({
        onStateChange: (active) => {
          if (!active) {
            stopMicHardware();
            setVoiceStatus(null);
          }
        },
        onInterim: (txt) => {
          setVoiceStatus(field === "code" ? "Capturing code dictation..." : `Hearing: "${txt}"`);
        },
        onFinal: (txt) => {
          stopMicHardware();
          if (field === "name") {
            setOperatorName(txt.trim().replace(/[.,!?]+$/g, ""));
            setVoiceStatus("Operator name captured. You may edit manually.");
          } else {
            const normalized = normalizeSpokenAccessCode(txt);
            setAccessCode(normalized);
            setVoiceStatus("Code dictated into masked field. Confirm manually before verifying.");
          }
        },
        onError: (msg) => {
          stopMicHardware();
          setVoiceError(msg);
          setVoiceStatus(null);
        },
      });

      if (!started.ok) {
        stopMicHardware();
        setVoiceError(started.error ?? "Could not start speech recognition.");
      }
    },
    [activeMicField, soundEnabled, stopMicHardware],
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    stopMicHardware();
    setAuthError(null);

    const trimmedName = operatorName.trim();
    if (!trimmedName) {
      setAuthError("Please enter your operator name before verifying.");
      return;
    }

    setVerifying(true);
    setStageIdx(0);

    try {
      const base = API_BASE.replace(/\/+$/, "");
      // Step 1 -> Step 2 while real backend verifies credentials
      await new Promise((r) => window.setTimeout(r, 420));
      setStageIdx(1);

      const res = await fetch(`${base}/auth/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          operator_name: trimmedName,
          access_code: accessCode,
        }),
      });

      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { detail?: string };
        setAuthError(errBody.detail || `Authorization denied (HTTP ${res.status}).`);
        setVerifying(false);
        setStageIdx(-1);
        return;
      }

      const data = (await res.json()) as AuthVerifyResponse;
      if (!data.verified) {
        setAuthError("Backend did not verify authorization.");
        setVerifying(false);
        setStageIdx(-1);
        return;
      }

      // Advance remaining verification stages ONLY after real backend approval
      setStageIdx(2);
      await new Promise((r) => window.setTimeout(r, 380));
      setStageIdx(3);
      await new Promise((r) => window.setTimeout(r, 380));
      setStageIdx(4);

      // Update active context session (do NOT store secret password in localStorage directly)
      setAnalystActor(data.operator);
      if (data.mode === "token_required" && accessCode.trim()) {
        setAnalystToken(accessCode.trim());
      }
      setAccessCode(""); // Clear secret code from component state immediately
      setVerifiedData(data);
      setVerifying(false);

      if (soundEnabled) {
        ttsRef.current?.stop();
        void ttsRef.current?.speak(
          "Identity confirmed. Security clearance authorized. Welcome to Nexus Sentinel.",
        );
      }
    } catch {
      setAuthError("Unable to reach authorization server. Verify backend is running.");
      setVerifying(false);
      setStageIdx(-1);
    }
  };

  return (
    <div className="relative w-full max-w-md overflow-hidden border border-cyan-400/35 bg-[#050b14]/82 p-6 text-slate-100 backdrop-blur-xl shadow-[0_0_48px_rgba(14,165,233,0.18)]">
      {/* Subtle vertical cyan scan beam while verifying */}
      {verifying && (
        <motion.div
          initial={{ x: "-100%" }}
          animate={{ x: "220%" }}
          transition={{ duration: 1.8, repeat: Infinity, ease: "easeInOut" }}
          className="pointer-events-none absolute inset-y-0 w-16 bg-gradient-to-r from-transparent via-cyan-400/20 to-transparent"
        />
      )}

      {/* Header */}
      <div className="mb-4 flex items-center justify-between border-b border-cyan-500/20 pb-3">
        <div className="flex items-center gap-2.5">
          {verifiedData ? (
            <ShieldCheck className="h-5 w-5 text-cyan-300" />
          ) : (
            <Fingerprint className="h-5 w-5 text-cyan-400" />
          )}
          <div>
            <p className="font-mono text-[11px] font-bold tracking-[0.22em] text-white">
              NEXUS SENTINEL
            </p>
            <p className="font-mono text-[8px] tracking-[0.18em] text-cyan-300/80">
              OPERATOR AUTHORIZATION TERMINAL
            </p>
          </div>
        </div>
        <span className="border border-cyan-500/30 bg-black/50 px-1.5 py-0.5 font-mono text-[8px] text-cyan-200/80">
          {authRequired === true ? "TOKEN AUTH" : authRequired === false ? "SANDBOX" : "LIVE CHECK"}
        </span>
      </div>

      {/* Live Audio Waveform Bar */}
      {activeMicField && (
        <div className="mb-3 flex h-7 items-center justify-center gap-1 border border-cyan-400/35 bg-cyan-950/25 px-3">
          {Array.from({ length: 16 }).map((_, i) => {
            const h = Math.max(4, Math.round(audioLevel * 22 * (0.55 + ((i * 7) % 5) * 0.14)));
            return (
              <span
                key={i}
                className="w-1 rounded-full bg-cyan-300 transition-[height] duration-75"
                style={{ height: `${h}px` }}
              />
            );
          })}
        </div>
      )}

      <AnimatePresence mode="wait">
        {!verifiedData ? (
          <motion.form
            key="form"
            onSubmit={handleSubmit}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="space-y-3.5"
          >
            {/* 1. Operator Name + Independent Mic */}
            <div>
              <label className="mb-1 block font-mono text-[9px] tracking-[0.18em] text-slate-300">
                ENTER OPERATOR NAME
              </label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={operatorName}
                  onChange={(e) => setOperatorName(e.target.value)}
                  placeholder="Speak or type operator name..."
                  autoComplete="username"
                  disabled={verifying}
                  className="min-w-0 flex-1 border border-cyan-500/30 bg-[#020810] px-2.5 py-2 font-mono text-xs text-white placeholder:text-slate-500 focus:border-cyan-300 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void startFieldMic("name")}
                  disabled={verifying}
                  aria-label="Dictate operator name"
                  title="Speak operator name"
                  className={`border px-2.5 transition ${
                    activeMicField === "name"
                      ? "border-red-400 bg-red-500/20 text-red-200"
                      : "border-cyan-500/35 bg-cyan-500/10 text-cyan-200 hover:border-cyan-300"
                  }`}
                >
                  {activeMicField === "name" ? (
                    <MicOff className="h-4 w-4" />
                  ) : (
                    <Mic className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            {/* 2. Secret Authorization Code + Independent Mic */}
            <div>
              <label className="mb-1 block font-mono text-[9px] tracking-[0.18em] text-slate-300">
                ENTER SECRET ACCESS CODE
              </label>
              <div className="flex gap-1.5">
                <div className="relative flex min-w-0 flex-1 items-center">
                  <input
                    type={showCode ? "text" : "password"}
                    value={accessCode}
                    onChange={(e) => setAccessCode(e.target.value)}
                    placeholder={
                      authRequired === false
                        ? "Optional in open local sandbox"
                        : "Speak or type access code..."
                    }
                    autoComplete="current-password"
                    disabled={verifying}
                    className="w-full border border-cyan-500/30 bg-[#020810] px-2.5 py-2 pr-8 font-mono text-xs text-white placeholder:text-slate-500 focus:border-cyan-300 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCode((v) => !v)}
                    aria-label={showCode ? "Hide access code" : "Show access code"}
                    className="absolute right-2 text-slate-400 hover:text-cyan-200"
                  >
                    {showCode ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => void startFieldMic("code")}
                  disabled={verifying}
                  aria-label="Dictate secret access code"
                  title="Dictate access code (letters/numbers)"
                  className={`border px-2.5 transition ${
                    activeMicField === "code"
                      ? "border-red-400 bg-red-500/20 text-red-200"
                      : "border-cyan-500/35 bg-cyan-500/10 text-cyan-200 hover:border-cyan-300"
                  }`}
                >
                  {activeMicField === "code" ? (
                    <MicOff className="h-4 w-4" />
                  ) : (
                    <Mic className="h-4 w-4" />
                  )}
                </button>
              </div>
              <p className="mt-1 font-mono text-[8px] text-slate-400">
                Voice dictation never auto-submits. Review before confirming.
              </p>
            </div>

            {voiceStatus && (
              <p className="border border-cyan-500/25 bg-cyan-950/25 px-2 py-1 font-mono text-[9px] text-cyan-200">
                {voiceStatus}
              </p>
            )}
            {voiceError && (
              <p className="border border-amber-500/40 bg-amber-950/25 px-2 py-1 font-mono text-[9px] text-amber-200">
                {voiceError}
              </p>
            )}
            {authError && (
              <p className="flex items-center gap-1.5 border border-red-500/50 bg-red-950/30 px-2.5 py-1.5 font-mono text-[9px] text-red-200">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                <span>{authError}</span>
              </p>
            )}

            {/* Sequential Verification Progress (live backend driven) */}
            {stageIdx >= 0 && (
              <div className="space-y-1 font-mono text-[9px] tracking-[0.12em]">
                {VERIFICATION_STAGES.map((label, i) => {
                  const done = i < stageIdx;
                  const active = i === stageIdx;
                  return (
                    <div
                      key={label}
                      className={`flex items-center justify-between border px-2 py-1 ${
                        done
                          ? "border-cyan-400/40 bg-cyan-500/10 text-cyan-200"
                          : active
                            ? "border-sky-300/60 bg-sky-500/15 text-white"
                            : "border-slate-800 bg-black/30 text-slate-600"
                      }`}
                    >
                      <span>{label}</span>
                      {done && <CheckCircle2 className="h-3 w-3 text-cyan-300" />}
                    </div>
                  );
                })}
              </div>
            )}

            <button
              type="submit"
              disabled={verifying}
              className="w-full border border-cyan-300/80 bg-cyan-500/15 py-2.5 font-mono text-[11px] font-bold tracking-[0.22em] text-white transition hover:bg-cyan-500/25 disabled:opacity-60"
            >
              {verifying ? "VERIFYING..." : "CONFIRM & AUTHORIZE"}
            </button>
          </motion.form>
        ) : (
          <motion.div
            key="verified"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="space-y-3 text-center font-mono"
          >
            <div className="space-y-1 border border-cyan-400/35 bg-[#020a14]/85 p-3.5 text-[10px] tracking-[0.16em]">
              <p className="text-xs font-bold text-white">NEXUS SENTINEL</p>
              <p className="text-cyan-300">OPERATOR VERIFIED</p>
              <p className="text-cyan-200">SECURITY CLEARANCE CONFIRMED</p>
              <p className="text-sky-100">COMMAND ACCESS AUTHORIZED</p>
            </div>

            <div className="space-y-1 border border-slate-700/60 bg-black/30 p-2.5 text-[9px] text-slate-300">
              <div className="flex justify-between">
                <span>OPERATOR</span>
                <span className="font-semibold text-white">{verifiedData.operator}</span>
              </div>
              <div className="flex justify-between">
                <span>CLEARANCE</span>
                <span className="font-semibold text-cyan-300">{verifiedData.clearance}</span>
              </div>
              <div className="flex justify-between">
                <span>SESSION</span>
                <span className="text-slate-400">{verifiedData.session_id}</span>
              </div>
            </div>

            <motion.button
              type="button"
              onClick={onAuthorized}
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
              className="group relative w-full overflow-hidden border border-cyan-300 bg-cyan-500/15 py-3 font-mono text-xs font-bold tracking-[0.22em] text-white shadow-[0_0_24px_rgba(34,211,238,0.35)] hover:bg-cyan-500/25"
            >
              <span className="pointer-events-none absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-cyan-200/30 to-transparent transition-transform duration-700 group-hover:translate-x-full" />
              ENTER COMMAND CENTER
            </motion.button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
