"use client";

import React, { useState } from "react";
import dynamic from "next/dynamic";
import { Hand } from "lucide-react";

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
        className={`fixed bottom-5 right-5 z-[80] inline-flex items-center gap-2 border px-3.5 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.16em] backdrop-blur-md transition-all ${open
          ? "border-[#39E6FF]/85 bg-[#101329]/95 text-[#39E6FF]"
          : "border-[#9295B5]/60 bg-[#070711]/95 text-[#E5E6FA] hover:border-[#39E6FF] hover:text-[#39E6FF]"
          }`}
      >
        <span
          className={`h-2 w-2 ${open ? "animate-pulse bg-[#39E6FF]" : "bg-[#318BFF]"
            }`}
        />
        <Hand className="h-3.5 w-3.5" />
        <span>DOOM // GAUNTLET CONTROL</span>
      </button>
    </>
  );
}
