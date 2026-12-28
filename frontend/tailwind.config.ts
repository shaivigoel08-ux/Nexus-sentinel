import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        void: "#06110C",
        surface: "#091811",
        panel: "#0C1B14",
        elevated: "#10251A",
        border: "#1C3528",
        muted: "#91A49A",
        ice: "#E6F0E9",
        latveria: {
          bg: "#06110C",
          surface: "#091811",
          card: "#0C1B14",
          elevated: "#10251A",
          emerald: "#00D98B",
          green: "#00A86B",
          silver: "#A8B7AE",
          text: "#E6F0E9",
          muted: "#91A49A",
        },
        cyan: {
          glow: "#00D98B",
          dim: "#00A86B",
        },
        emerald: {
          glow: "#10B981",
        },
        amber: {
          glow: "#F59E0B",
        },
        rose: {
          glow: "#EF4444",
        },
        violet: {
          glow: "#A8B7AE",
        },
      },
      fontFamily: {
        sans: ["Inter", "Segoe UI", "system-ui", "-apple-system", "sans-serif"],
        mono: ["JetBrains Mono", "Cascadia Code", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      boxShadow: {
        glow: "0 0 0 1px rgba(0, 217, 139, 0.25)",
        card: "0 4px 20px -12px rgba(0, 0, 0, 0.7)",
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
