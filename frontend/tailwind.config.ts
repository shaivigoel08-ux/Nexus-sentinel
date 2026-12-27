import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        void: "#06090f",
        surface: "#0b1018",
        panel: "#0f1520",
        elevated: "#151e2c",
        border: "#1f2b3d",
        muted: "#8093ad",
        ice: "#e8eef7",
        cyan: {
          glow: "#38bdf8",
          dim: "#0284c7",
        },
        emerald: {
          glow: "#10b981",
        },
        amber: {
          glow: "#f59e0b",
        },
        rose: {
          glow: "#f43f5e",
        },
        violet: {
          glow: "#94a3b8",
        },
      },
      fontFamily: {
        sans: ["var(--font-sans)", "Inter", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "JetBrains Mono", "ui-monospace", "monospace"],
      },
      boxShadow: {
        glow: "0 0 0 1px rgba(56, 189, 248, 0.22)",
        card: "0 1px 2px rgba(0, 0, 0, 0.45)",
      },
      keyframes: {
        pulseRing: {
          "0%": { transform: "scale(0.92)", opacity: "0.65" },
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
