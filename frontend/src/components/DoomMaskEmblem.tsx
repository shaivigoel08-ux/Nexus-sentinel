import React from "react";

/**
 * Original gothic metallic silver mask & dark emerald hood insignia
 * created exclusively for DOCTOR DOOM — NEXUS SENTINEL.
 */
export function DoomMaskEmblem({ className = "h-12 w-12" }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 120" className={className} aria-label="Doctor Doom Nexus Emblem">
      <defs>
        <linearGradient id="doomHood" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#24194A" />
          <stop offset="60%" stopColor="#101329" />
          <stop offset="100%" stopColor="#070711" />
        </linearGradient>
        <linearGradient id="doomSilver" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#E5E6FA" />
          <stop offset="45%" stopColor="#9295B5" />
          <stop offset="100%" stopColor="#46504b" />
        </linearGradient>
        <linearGradient id="doomPlateDark" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#89948e" />
          <stop offset="100%" stopColor="#333969" />
        </linearGradient>
      </defs>

      {/* Dark forest-green hooded cloak frame */}
      <path
        d="M60 6 L104 34 L110 92 L82 114 L38 114 L10 92 L16 34 Z"
        fill="url(#doomHood)"
        stroke="#543B9E"
        strokeWidth="2"
      />
      {/* Inner gothic hood shadow */}
      <path
        d="M60 16 L94 39 L97 86 L76 105 L44 105 L23 86 L26 39 Z"
        fill="#070711"
        stroke="#318BFF"
        strokeOpacity="0.4"
        strokeWidth="1"
      />

      {/* Sculpted metallic silver faceplate */}
      <path
        d="M60 24 L84 40 L82 78 L69 98 L51 98 L38 78 L36 40 Z"
        fill="url(#doomSilver)"
        stroke="#2D335E"
        strokeWidth="1.6"
      />

      {/* Brow & cheekbone angular bevel lines */}
      <path d="M36 44 L60 52 L84 44" fill="none" stroke="#313766" strokeWidth="2.2" />
      <path d="M60 24 L60 52" fill="none" stroke="#F3F2FF" strokeOpacity="0.65" strokeWidth="1" />

      {/* Emerald glowing eye slits */}
      <path d="M42 50 L55 54 L53 58 L41 55 Z" fill="#39E6FF" />
      <path d="M78 50 L65 54 L67 58 L79 55 Z" fill="#39E6FF" />

      {/* Lower jaw metallic vent grille */}
      <path
        d="M44 74 L76 74 L70 94 L50 94 Z"
        fill="url(#doomPlateDark)"
        stroke="#252A4A"
        strokeWidth="1.2"
      />
      <line x1="50" y1="78" x2="50" y2="90" stroke="#101329" strokeWidth="1.8" />
      <line x1="55" y1="78" x2="55" y2="91" stroke="#101329" strokeWidth="1.8" />
      <line x1="60" y1="78" x2="60" y2="91" stroke="#101329" strokeWidth="1.8" />
      <line x1="65" y1="78" x2="65" y2="91" stroke="#101329" strokeWidth="1.8" />
      <line x1="70" y1="78" x2="70" y2="90" stroke="#101329" strokeWidth="1.8" />

      {/* Subtle emerald forehead jewel */}
      <path d="M60 32 L63 36 L60 40 L57 36 Z" fill="#39E6FF" />
    </svg>
  );
}
