import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        void: "#070711",
        surface: "#101329",
        panel: "#14172B",
        elevated: "#1A1E38",
        border: "#252A4A",
        muted: "#9295B5",
        ice: "#F3F2FF",
        multiverse: {
          bg: "#070711",
          surface: "#101329",
          card: "#14172B",
          violet: "#7545FF",
          blue: "#318BFF",
          cyan: "#39E6FF",
          magenta: "#D34BFF",
          crimson: "#FF365F",
          text: "#F3F2FF",
          muted: "#9295B5",
        },
        latveria: {
          bg: "#070711",
          surface: "#101329",
          card: "#14172B",
          elevated: "#1A1E38",
          emerald: "#39E6FF",
          green: "#7545FF",
          silver: "#B4B7D6",
          text: "#F3F2FF",
          muted: "#9295B5",
        },
        cyan: {
          glow: "#39E6FF",
          dim: "#318BFF",
        },
        emerald: {
          glow: "#318BFF",
        },
        amber: {
          glow: "#F59E0B",
        },
        rose: {
          glow: "#FF365F",
        },
        violet: {
          glow: "#7545FF",
        },
        magenta: {
          glow: "#D34BFF",
        },
      },
      fontFamily: {
        display: ["var(--font-michroma)", "Michroma", "Oxanium", "sans-serif"],
        heading: ["var(--font-oxanium)", "Oxanium", "Exo 2", "sans-serif"],
        sans: ["var(--font-exo2)", "Exo 2", "system-ui", "-apple-system", "sans-serif"],
        mono: ["var(--font-oxanium)", "Oxanium", "JetBrains Mono", "ui-monospace", "monospace"],
      },
      boxShadow: {
        glow: "0 0 0 1px rgba(117, 69, 255, 0.32), 0 0 24px -8px rgba(57, 230, 255, 0.25)",
        card: "0 8px 28px -12px rgba(3, 4, 16, 0.85), inset 0 1px 0 rgba(117, 69, 255, 0.08)",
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
