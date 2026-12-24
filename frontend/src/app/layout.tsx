import type { Metadata } from "next";
import "@/styles/globals.css";
import { SentinelProvider } from "@/contexts/SentinelContext";
import { AppShell } from "@/components/AppShell";

export const metadata: Metadata = {
  title: "NEXUS SENTINEL — AI Cybersecurity Simulation Console",
  description:
    "AI-powered defensive cybersecurity intelligence and synthetic incident simulation platform. All data and actions are simulated locally.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <SentinelProvider>
          <AppShell>{children}</AppShell>
        </SentinelProvider>
      </body>
    </html>
  );
}
