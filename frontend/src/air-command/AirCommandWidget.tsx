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
          ? "border-[#00e676]/85 bg-[#081a10]/95 text-[#00e676]"
          : "border-[#9aa6a0]/60 bg-[#07110b]/94 text-[#dbe4de] hover:border-[#00e676] hover:text-[#00e676]"
          }`}
      >
        <span
          className={`h-2 w-2 ${open ? "animate-pulse bg-[#00e676]" : "bg-[#10b981]"
            }`}
        />
        <Hand className="h-3.5 w-3.5" />
        <span>DOOM // GAUNTLET CONTROL</span>
      </button>
    </>
  );
}
