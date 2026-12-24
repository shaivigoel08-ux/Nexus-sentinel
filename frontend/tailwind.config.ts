import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        void: "#05080f",
        surface: "#0a101b",
        panel: "#0e1625",
        elevated: "#131e30",
        border: "#1d2c44",
        muted: "#7d90a9",
        ice: "#e6f0ff",
        cyan: {
          glow: "#22d3ee",
          dim: "#0e7490",
        },
        emerald: {
          glow: "#34d399",
        },
        amber: {
          glow: "#fbbf24",
        },
        rose: {
          glow: "#fb7185",
        },
        violet: {
          glow: "#a78bfa",
        },
      },
      fontFamily: {
        sans: ["var(--font-sans)", "Inter", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "JetBrains Mono", "ui-monospace", "monospace"],
      },
      boxShadow: {
        glow: "0 0 32px -12px rgba(34, 211, 238, 0.45)",
        card: "0 12px 40px -24px rgba(0, 0, 0, 0.9)",
      },
      keyframes: {
        pulseRing: {
          "0%": { transform: "scale(0.9)", opacity: "0.7" },
          "70%": { transform: "scale(1.6)", opacity: "0" },
          "100%": { transform: "scale(1.6)", opacity: "0" },
        },
      },
      animation: {
        pulseRing: "pulseRing 2s cubic-bezier(0.4, 0, 0.6, 1) infinite",
      },
    },
  },
  plugins: [],
};

export default config;
