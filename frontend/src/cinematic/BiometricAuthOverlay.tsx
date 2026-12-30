"use client";

import React, { useEffect, useState } from "react";
import { Fingerprint, Lock, RotateCcw, ShieldCheck } from "lucide-react";
import { useSentinel } from "@/contexts/SentinelContext";

type AuthStage = "idle" | "scanning" | "verifying" | "granted";

/**
 * Purely visual biometric-style command authorisation animation.
 * Does NOT replace, intercept, or modify Nexus Sentinel's real X-Analyst-Token authentication.
 */
export function BiometricAuthOverlay() {
  const { analystActor } = useSentinel();
  const [stage, setStage] = useState<AuthStage>("idle");
  const [progress, setProgress] = useState(0);
  const [hashPreview, setHashPreview] = useState("A7F4 · 99C1 · 0E3D · 41B8");

  useEffect(() => {
    if (stage !== "scanning" && stage !== "verifying") return;

    const tick = window.setInterval(() => {
      const hex = () =>
        Math.floor(Math.random() * 0xffff)
          .toString(16)
          .toUpperCase()
          .padStart(4, "0");
      setHashPreview(`${hex()} · ${hex()} · ${hex()} · ${hex()}`);
    }, 90);

    if (stage === "scanning") {
      const start = performance.now();
      const prog = window.setInterval(() => {
        const pct = Math.min(100, Math.round(((performance.now() - start) / 1800) * 100));
        setProgress(pct);
      }, 50);
      const next = window.setTimeout(() => {
        setProgress(100);
        setStage("verifying");
      }, 1850);
      return () => {
        window.clearInterval(tick);
        window.clearInterval(prog);
        window.clearTimeout(next);
      };
    }

    const done = window.setTimeout(() => {
      setStage("granted");
    }, 1100);
    return () => {
      window.clearInterval(tick);
      window.clearTimeout(done);
    };
  }, [stage]);

  const startSequence = () => {
    setProgress(0);
    setStage("scanning");
  };

  const reset = () => {
    setProgress(0);
    setStage("idle");
  };

  return (
    <div className="grid grid-cols-1 gap-5 md:grid-cols-12">
      {/* Scanner chamber */}
      <div className="relative flex flex-col items-center justify-center overflow-hidden rounded-lg border border-[#252A4A] bg-[#070711] p-6 md:col-span-7">
        <div className="nsx-hud-grid pointer-events-none absolute inset-0 opacity-45" />

        <div className="relative flex h-56 w-56 items-center justify-center">
          {/* Outer rotating retinal ring */}
          <svg
            viewBox="0 0 220 220"
            className={`absolute inset-0 h-full w-full ${
              stage === "scanning" || stage === "verifying"
                ? "nsx-spin-fast"
                : "nsx-spin-slow"
            }`}
            aria-hidden="true"
          >
            <circle
              cx="110"
              cy="110"
              r="100"
              fill="none"
              stroke={stage === "granted" ? "#318BFF" : "#39E6FF"}
              strokeOpacity="0.5"
              strokeWidth="1.5"
              strokeDasharray="16 10 4 10"
            />
            <circle
              cx="110"
              cy="110"
              r="84"
              fill="none"
              stroke={stage === "verifying" ? "#39E6FF" : "#39E6FF"}
              strokeOpacity="0.4"
              strokeWidth="2"
              strokeDasharray="36 24"
            />
          </svg>

          {/* Inner concentric ridge chamber */}
          <div
            className={`relative flex h-36 w-36 items-center justify-center overflow-hidden rounded-full border-2 transition-colors duration-300 ${
              stage === "granted"
                ? "border-[#318BFF] bg-[#141A3A] shadow-[0_0_40px_rgba(49, 139, 255,0.45)]"
                : stage === "verifying"
                  ? "border-[#39E6FF] bg-[#061824] shadow-[0_0_32px_rgba(57, 230, 255,0.4)]"
                  : stage === "scanning"
                    ? "border-[#39E6FF] bg-[#121633] shadow-[0_0_28px_rgba(57, 230, 255,0.35)]"
                    : "border-[#252A4A] bg-[#06130d]"
            }`}
          >
            {stage === "granted" ? (
              <ShieldCheck className="h-16 w-16 text-[#318BFF]" />
            ) : (
              <Fingerprint
                className={`h-16 w-16 transition-colors ${
                  stage === "verifying"
                    ? "text-[#39E6FF]"
                    : stage === "scanning"
                      ? "text-[#39E6FF]"
                      : "text-[#39E6FF]/60"
                }`}
              />
            )}

            {(stage === "scanning" || stage === "verifying") && (
              <div
                className="nsx-ridge-beam absolute inset-x-0 h-1 bg-[#39E6FF] shadow-[0_0_16px_rgba(57, 230, 255,0.95)]"
              />
            )}
          </div>
        </div>

        <p
          className={`mt-4 font-mono text-xs font-bold uppercase tracking-[0.22em] ${
            stage === "granted"
              ? "nsx-text-glow text-[#318BFF]"
              : stage === "verifying"
                ? "nsx-text-glow-cyan text-[#39E6FF]"
                : "text-[#39E6FF]"
          }`}
        >
          {stage === "idle" && "Awaiting Biometric Handshake"}
          {stage === "scanning" && `Scanning Dermal & Iris Signature · ${progress}%`}
          {stage === "verifying" && "Aligning Cryptographic Key Vector..."}
          {stage === "granted" && "Command Authorization Verified"}
        </p>

        <div className="mt-4 flex gap-2.5">
          <button
            type="button"
            onClick={startSequence}
            disabled={stage === "scanning" || stage === "verifying"}
            className="inline-flex items-center gap-2 rounded-md border border-[#39E6FF]/60 bg-[#39E6FF]/15 px-4 py-2 font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-[#39E6FF] transition hover:bg-[#39E6FF]/25 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Lock className="h-3.5 w-3.5" />
            <span>{stage === "granted" ? "Re-Authorize" : "Initiate Scan"}</span>
          </button>
          <button
            type="button"
            onClick={reset}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#252A4A] bg-[#14172B] px-3 py-2 font-mono text-[11px] uppercase tracking-[0.12em] text-[#9295B5] hover:text-[#F3F2FF]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset</span>
          </button>
        </div>
      </div>

      {/* Telemetry & disclaimer panel */}
      <div className="flex flex-col justify-between space-y-4 rounded-lg border border-[#252A4A] bg-[#0B0D1D] p-4 font-mono text-xs md:col-span-5">
        <div className="space-y-3">
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#39E6FF]">
            Authorization Telemetry
          </p>
          <div className="space-y-2 rounded border border-[#252A4A] bg-[#070711] p-3 text-[11px]">
            <div className="flex justify-between">
              <span className="text-[#9295B5]">OPERATOR</span>
              <span className="text-[#F3F2FF]">{analystActor || "soc-analyst"}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#9295B5]">RETINAL MATCH</span>
              <span className={stage === "granted" ? "text-[#318BFF]" : "text-[#F3F2FF]"}>
                {stage === "granted" ? "99.94%" : stage === "verifying" ? "96.2%" : `${Math.round(progress * 0.94)}%`}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#9295B5]">PALM RIDGE</span>
              <span className={stage === "granted" ? "text-[#318BFF]" : "text-[#F3F2FF]"}>
                {stage === "granted" ? "LOCKED" : stage === "idle" ? "STANDBY" : "SAMPLING"}
              </span>
            </div>
            <div className="border-t border-[#252A4A] pt-2">
              <span className="block text-[9px] text-[#6D7196]">SESSION DIGEST</span>
              <span className="text-[10px] tracking-[0.1em] text-[#39E6FF]">{hashPreview}</span>
            </div>
          </div>

          {/* Progress meter */}
          <div>
            <div className="mb-1 flex justify-between text-[10px] text-[#9295B5]">
              <span>VERIFICATION MATRIX</span>
              <span>{stage === "granted" ? "100%" : `${progress}%`}</span>
            </div>
            <div className="h-2 overflow-hidden rounded bg-[#14172B]">
              <div
                className={`h-full transition-all duration-150 ${
                  stage === "granted" ? "bg-[#318BFF]" : "bg-[#39E6FF]"
                }`}
                style={{ width: `${stage === "granted" ? 100 : progress}%` }}
              />
            </div>
          </div>
        </div>

        <p className="rounded border border-[#252A4A]/80 bg-[#101329] p-2.5 text-[10px] leading-relaxed text-[#9295B5]">
          Visual simulation only. Real API authentication continues to use your existing{" "}
          <span className="text-[#39E6FF]">X-Analyst-Token</span> session without modification.
        </p>
      </div>
    </div>
  );
}
