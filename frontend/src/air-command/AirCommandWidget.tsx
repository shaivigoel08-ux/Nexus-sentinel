"use client";

import React, { useState } from "react";
import dynamic from "next/dynamic";
import { Hand } from "lucide-react";

// Lazy-load the heavy computer vision panel ONLY when the user explicitly opens Air Command
const AirCommandPanel = dynamic(
  () => import("./AirCommandPanel").then((m) => m.AirCommandPanel),
  { ssr: false },
);

export function AirCommandWidget() {
  const [open, setOpen] = useState(false);

  return (
    <>
      {open && <AirCommandPanel onClose={() => setOpen(false)} />}

      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-pressed={open}
        className={`fixed bottom-5 right-5 z-[80] inline-flex items-center gap-2 border px-3.5 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.16em] backdrop-blur-md transition-all ${
          open
            ? "border-[#00ff88]/80 bg-[#04140e]/95 text-[#00ff88] shadow-[0_0_24px_rgba(0,255,136,0.3)]"
            : "border-[#00e5ff]/55 bg-[#050b0e]/92 text-[#e6fffb] shadow-[0_0_20px_rgba(0,229,255,0.2)] hover:border-[#00ff88] hover:text-[#00ff88]"
        }`}
      >
        <span
          className={`h-2 w-2 rounded-full ${
            open
              ? "animate-pulse bg-[#00ff88] shadow-[0_0_8px_#00ff88]"
              : "bg-[#00e5ff] shadow-[0_0_8px_#00e5ff]"
          }`}
        />
        <Hand className="h-3.5 w-3.5" />
        <span>NEXUS // AIR COMMAND</span>
      </button>
    </>
  );
}
