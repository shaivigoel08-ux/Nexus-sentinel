import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        void: "#050505",
        surface: "#0a0a0a",
        panel: "#0e0e0e",
        elevated: "#171717",
        border: "#262626",
        muted: "#8a8a8a",
        ice: "#f0f0f0",
        tactical: {
          red: "#cf4a3a",
          redDim: "#7d2c22",
          line: "#333333",
          grid: "#151515",
        },
        cyan: {
          glow: "#e5e5e5",
          dim: "#a3a3a3",
        },
        emerald: {
          glow: "#8aa88e",
        },
        amber: {
          glow: "#c98b4b",
        },
        rose: {
          glow: "#cf4a3a",
        },
        violet: {
          glow: "#a3a3a3",
        },
      },
      fontFamily: {
        sans: ["var(--font-mono)", "JetBrains Mono", "Cascadia Code", "ui-monospace", "monospace"],
        mono: ["var(--font-mono)", "JetBrains Mono", "Cascadia Code", "ui-monospace", "monospace"],
      },
      boxShadow: {
        glow: "0 0 0 1px rgba(207, 74, 58, 0.35)",
        card: "none",
      },
      keyframes: {
        pulseRing: {
          "0%": { transform: "scale(0.92)", opacity: "0.7" },
          "70%": { transform: "scale(1.55)", opacity: "0" },
          "100%": { transform: "scale(1.55)", opacity: "0" },
        },
      },
      animation: {
        pulseRing: "pulseRing 2.2s cubic-bezier(0.4, 0, 0.6, 1) infinite",
      },
    },
  },
  plugins: [],
};

export default config;
