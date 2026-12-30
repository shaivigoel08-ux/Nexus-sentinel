import type { Metadata } from "next";
import { Exo_2, Michroma, Oxanium } from "next/font/google";
import "@/styles/globals.css";
import { SentinelProvider } from "@/contexts/SentinelContext";
import { AppShell } from "@/components/AppShell";
import { CinematicLayer } from "@/cinematic/CinematicLayer";

const michroma = Michroma({
  subsets: ["latin"],
  weight: ["400"],
  variable: "--font-michroma",
  display: "swap",
});

const oxanium = Oxanium({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-oxanium",
  display: "swap",
});

const exo2 = Exo_2({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700"],
  variable: "--font-exo2",
  display: "swap",
});

export const metadata: Metadata = {
  title: "NEXUS SENTINEL — AI Cybersecurity Simulation Console",
  description:
    "AI-powered defensive cybersecurity intelligence and synthetic incident simulation platform. All data and actions are simulated locally.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${michroma.variable} ${oxanium.variable} ${exo2.variable}`}
    >
      <body>
        <SentinelProvider>
          <AppShell>{children}</AppShell>
          <CinematicLayer />
        </SentinelProvider>
      </body>
    </html>
  );
}
