import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SentinelProvider } from "@/contexts/SentinelContext";
import { CinematicLayer } from "@/cinematic/CinematicLayer";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

function renderWithProviders() {
  return render(
    <SentinelProvider>
      <div data-testid="existing-site">
        <button type="button" onClick={() => {}}>
          Original Dashboard Action
        </button>
      </div>
      <CinematicLayer />
    </SentinelProvider>,
  );
}

describe("Additive Cinematic Enhancement Layer", () => {
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    vi.restoreAllMocks();
    vi.stubGlobal(
      "WebSocket",
      class {
        onopen: (() => void) | null = null;
        onmessage: ((ev: { data: string }) => void) | null = null;
        onclose: (() => void) | null = null;
        onerror: (() => void) | null = null;
        close() {}
      },
    );
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ status: "idle", items: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    vi.unstubAllGlobals();
  });

  it("shows the cinematic intro on load and reveals the original site immediately on Skip", async () => {
    renderWithProviders();

    const intro = await screen.findByRole("dialog", {
      name: /Nexus Sentinel cinematic opening sequence/i,
    });
    expect(intro).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /skip intro/i }));

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", {
          name: /Nexus Sentinel cinematic opening sequence/i,
        }),
      ).not.toBeInTheDocument();
    });
    expect(screen.getByTestId("existing-site")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /original dashboard action/i }),
    ).toBeInTheDocument();
  });

  it("respects the opt-out Play intro on load toggle", async () => {
    window.localStorage.setItem("nsx_intro_autoplay_v1", "0");
    renderWithProviders();

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /FX \/\/ CINEMATIC SUITE/i }),
      ).toBeInTheDocument();
    });
    expect(
      screen.queryByRole("dialog", {
        name: /Nexus Sentinel cinematic opening sequence/i,
      }),
    ).not.toBeInTheDocument();
  });

  it("toggles non-blocking Defense Shield and Zero Hour overlays with pointer-events-none", async () => {
    window.localStorage.setItem("nsx_intro_autoplay_v1", "0");
    renderWithProviders();

    fireEvent.click(
      screen.getByRole("button", { name: /FX \/\/ CINEMATIC SUITE/i }),
    );
    fireEvent.click(screen.getByRole("button", { name: /^shield$/i }));
    fireEvent.click(screen.getByRole("button", { name: /^zero hour$/i }));

    const shield = await screen.findByTestId("nsx-shield-overlay");
    const zeroHour = await screen.findByTestId("nsx-zero-hour-overlay");
    expect(shield.className).toContain("pointer-events-none");
    expect(zeroHour.className).toContain("pointer-events-none");

    // Master kill-switch immediately clears all overlays without touching original site
    fireEvent.click(screen.getByRole("button", { name: /disable fx/i }));
    await waitFor(() => {
      expect(screen.queryByTestId("nsx-shield-overlay")).not.toBeInTheDocument();
      expect(
        screen.queryByTestId("nsx-zero-hour-overlay"),
      ).not.toBeInTheDocument();
    });
    expect(screen.getByTestId("existing-site")).toBeInTheDocument();
    expect(window.localStorage.getItem("nsx_cinematic_enabled_v1")).toBe("0");
  });

  it("opens interactive visual experiences in a portal and closes them cleanly with Escape", async () => {
    window.localStorage.setItem("nsx_intro_autoplay_v1", "0");
    renderWithProviders();

    fireEvent.click(
      screen.getByRole("button", { name: /FX \/\/ CINEMATIC SUITE/i }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Timeline Divergence/i }),
    );

    const timelineDialog = await screen.findByRole("dialog", {
      name: /Timeline Divergence Visualisation/i,
    });
    expect(timelineDialog).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", {
          name: /Timeline Divergence Visualisation/i,
        }),
      ).not.toBeInTheDocument();
    });

    // Open Biometric Auth simulation and verify disclaimer + interaction
    fireEvent.click(
      screen.getByRole("button", { name: /FX \/\/ CINEMATIC SUITE/i }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Biometric Command Auth/i }),
    );
    expect(
      await screen.findByRole("dialog", {
        name: /Biometric Command Authorisation/i,
      }),
    ).toBeInTheDocument();
    expect(screen.getByText(/X-Analyst-Token/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /close visual experience/i }));

    // Open AI Core and switch mode
    fireEvent.click(
      screen.getByRole("button", { name: /FX \/\/ CINEMATIC SUITE/i }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /AI Intelligence Core/i }),
    );
    expect(await screen.findByText(/AI CORE \/\/ Scanning/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Overclock/i }));
    expect(await screen.findByText(/AI CORE \/\/ Overclock/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /close visual experience/i }));

    // Open Holographic Scanner and pause sweep
    fireEvent.click(
      screen.getByRole("button", { name: /FX \/\/ CINEMATIC SUITE/i }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Holographic Scanner/i }),
    );
    expect(await screen.findByRole("button", { name: /pause sweep/i })).toBeInTheDocument();
  });

  it("replays the intro cleanly at 0% on demand and dismisses on Escape", async () => {
    window.localStorage.setItem("nsx_intro_autoplay_v1", "0");
    renderWithProviders();

    fireEvent.click(
      screen.getByRole("button", { name: /FX \/\/ CINEMATIC SUITE/i }),
    );
    fireEvent.click(screen.getByRole("button", { name: /replay intro/i }));

    expect(
      await screen.findByRole("dialog", {
        name: /Nexus Sentinel cinematic opening sequence/i,
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /skip intro/i })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", {
          name: /Nexus Sentinel cinematic opening sequence/i,
        }),
      ).not.toBeInTheDocument();
    });
  });

  it("toggles Dimensional Abilities powers, opens Portal Jump, and resets cleanly", async () => {
    window.localStorage.setItem("nsx_intro_autoplay_v1", "0");
    renderWithProviders();

    // Open Dimensional Abilities dock
    fireEvent.click(
      screen.getByRole("button", { name: /DIMENSIONAL ABILITIES/i }),
    );
    expect(
      await screen.findByRole("dialog", { name: /Dimensional Abilities Control/i }),
    ).toBeInTheDocument();

    // Time Freeze
    fireEvent.click(screen.getByRole("button", { name: /time freeze/i }));
    expect(await screen.findByTestId("nsx-time-freeze-overlay")).toBeInTheDocument();
    expect(document.documentElement.getAttribute("data-ns-time-freeze")).toBe("1");

    // Gravity cycle: normal -> low -> reverse
    fireEvent.click(screen.getByRole("button", { name: /grav: normal/i }));
    expect(document.documentElement.getAttribute("data-ns-gravity")).toBe("low");
    fireEvent.click(screen.getByRole("button", { name: /grav: low/i }));
    expect(document.documentElement.getAttribute("data-ns-gravity")).toBe("reverse");

    // X-Ray Vision
    fireEvent.click(screen.getByRole("button", { name: /x-ray vision/i }));
    expect(await screen.findByTestId("nsx-xray-overlay")).toBeInTheDocument();
    expect(document.documentElement.getAttribute("data-ns-xray")).toBe("1");

    // Multiverse Shift: prime -> solar
    fireEvent.click(screen.getByRole("button", { name: /realm: prime/i }));
    expect(document.documentElement.getAttribute("data-ns-shift")).toBe("solar");

    // Reality Rewind
    fireEvent.click(screen.getByRole("button", { name: /^rewind$/i }));
    expect(await screen.findByTestId("nsx-rewind-overlay")).toBeInTheDocument();

    // Reset All Active Powers
    fireEvent.click(
      screen.getByRole("button", { name: /reset all active powers/i }),
    );
    await waitFor(() => {
      expect(document.documentElement.getAttribute("data-ns-time-freeze")).toBeNull();
      expect(document.documentElement.getAttribute("data-ns-gravity")).toBeNull();
      expect(document.documentElement.getAttribute("data-ns-xray")).toBeNull();
      expect(document.documentElement.getAttribute("data-ns-shift")).toBeNull();
    });

    // Portal Jump full-screen gateway selector
    fireEvent.click(screen.getByRole("button", { name: /portal jump/i }));
    expect(
      await screen.findByRole("dialog", { name: /Dimensional Portal Jump Gateway/i }),
    ).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: /Dimensional Portal Jump Gateway/i }),
      ).not.toBeInTheDocument();
    });
  });

  it("closes sibling dock cleanly when switching between FX Suite and Dimensional Abilities", async () => {
    window.localStorage.setItem("nsx_intro_autoplay_v1", "0");
    renderWithProviders();

    fireEvent.click(
      screen.getByRole("button", { name: /FX \/\/ CINEMATIC SUITE/i }),
    );
    expect(await screen.findByRole("dialog", { name: /Cinematic FX Suite/i })).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: /DIMENSIONAL ABILITIES/i }),
    );
    expect(
      await screen.findByRole("dialog", { name: /Dimensional Abilities Control/i }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: /Cinematic FX Suite/i })).not.toBeInTheDocument();
    });
  });

  it("opens Cosmic Constellation navigation, triggers Gravity Well, and fires Parallel Reality Split", async () => {
    window.localStorage.setItem("nsx_intro_autoplay_v1", "0");
    renderWithProviders();

    // Open Constellation Map from Dimensional Abilities
    fireEvent.click(
      screen.getByRole("button", { name: /DIMENSIONAL ABILITIES/i }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /^constellation$/i }),
    );
    expect(
      await screen.findByRole("dialog", { name: /Cosmic Constellation Navigation/i }),
    ).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: /Cosmic Constellation Navigation/i }),
      ).not.toBeInTheDocument();
    });

    // Activate & close Gravity Well
    fireEvent.click(
      screen.getByRole("button", { name: /DIMENSIONAL ABILITIES/i }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /gravity well/i }),
    );
    expect(await screen.findByTestId("nsx-gravity-well")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /close gravity well/i }));
    await waitFor(() => {
      expect(screen.queryByTestId("nsx-gravity-well")).not.toBeInTheDocument();
    });

    // Fire Parallel Reality Split
    fireEvent.click(
      screen.getByRole("button", { name: /DIMENSIONAL ABILITIES/i }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /reality split/i }),
    );
    expect(await screen.findByTestId("nsx-reality-split")).toBeInTheDocument();
  });
});
