import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useApi } from "@/hooks/useApi";
import { IntelligenceConsole } from "@/intelligence/IntelligenceConsole";
import { SentinelProvider } from "@/contexts/SentinelContext";
import * as apiModule from "@/services/api";

let mockSearchParamsValue = "";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(mockSearchParamsValue),
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function ApiProbe({ path }: { path: string | null }) {
  const state = useApi<{ label: string }>(path);
  return (
    <div>
      <span data-testid="loading">{String(state.loading)}</span>
      <span data-testid="data">{state.data ? state.data.label : "null"}</span>
      <span data-testid="error">{state.error ?? "null"}</span>
    </div>
  );
}

describe("useApi state transitions and concurrency", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("handles null -> valid path -> null with immediate loading state", async () => {
    const d1 = deferred<{ label: string }>();
    const spy = vi.spyOn(apiModule, "apiGet").mockImplementation(() => d1.promise);

    const { rerender } = render(<ApiProbe path={null} />);
    expect(screen.getByTestId("loading").textContent).toBe("false");
    expect(screen.getByTestId("data").textContent).toBe("null");
    expect(spy).not.toHaveBeenCalled();

    rerender(<ApiProbe path="items/1" />);
    expect(screen.getByTestId("loading").textContent).toBe("true");
    expect(screen.getByTestId("data").textContent).toBe("null");
    expect(spy).toHaveBeenCalledTimes(1);

    await act(async () => {
      d1.resolve({ label: "one" });
      await d1.promise;
    });
    expect(screen.getByTestId("loading").textContent).toBe("false");
    expect(screen.getByTestId("data").textContent).toBe("one");

    rerender(<ApiProbe path={null} />);
    expect(screen.getByTestId("loading").textContent).toBe("false");
    expect(screen.getByTestId("data").textContent).toBe("null");
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("clears previous data immediately on path A -> path B and ignores stale responses", async () => {
    const dA = deferred<{ label: string }>();
    const dB = deferred<{ label: string }>();
    const dC = deferred<{ label: string }>();
    const spy = vi.spyOn(apiModule, "apiGet").mockImplementation((path) => {
      if (path === "a") return dA.promise;
      if (path === "b") return dB.promise;
      return dC.promise;
    });

    const { rerender } = render(<ApiProbe path="a" />);
    await act(async () => {
      dA.resolve({ label: "A" });
      await dA.promise;
    });
    expect(screen.getByTestId("data").textContent).toBe("A");

    rerender(<ApiProbe path="b" />);
    expect(screen.getByTestId("loading").textContent).toBe("true");
    expect(screen.getByTestId("data").textContent).toBe("null");

    // Rapid switch from b -> c before b resolves; resolve c first, then b late
    rerender(<ApiProbe path="c" />);
    await act(async () => {
      dC.resolve({ label: "C" });
      await dC.promise;
    });
    expect(screen.getByTestId("loading").textContent).toBe("false");
    expect(screen.getByTestId("data").textContent).toBe("C");

    await act(async () => {
      dB.resolve({ label: "B-stale" });
      await dB.promise;
    });
    expect(screen.getByTestId("data").textContent).toBe("C");
    expect(spy).toHaveBeenCalledTimes(3);
  });

  it("resets loading on request failure and aborts safely on unmount", async () => {
    const dErr = deferred<{ label: string }>();
    const dUnmount = deferred<{ label: string }>();
    let capturedSignal: AbortSignal | undefined;
    vi.spyOn(apiModule, "apiGet").mockImplementation((path, _p, signal) => {
      if (path === "err") return dErr.promise;
      capturedSignal = signal;
      return dUnmount.promise;
    });

    const { rerender, unmount } = render(<ApiProbe path="err" />);
    expect(screen.getByTestId("loading").textContent).toBe("true");

    await act(async () => {
      dErr.reject(new apiModule.ApiError(500, "boom"));
      try {
        await dErr.promise;
      } catch {
        // expected
      }
    });
    expect(screen.getByTestId("loading").textContent).toBe("false");
    expect(screen.getByTestId("error").textContent).toBe("boom");
    expect(screen.getByTestId("data").textContent).toBe("null");

    rerender(<ApiProbe path="unmount-test" />);
    unmount();
    expect(capturedSignal?.aborted).toBe(true);
  });
});

describe("IntelligenceConsole URL & manual selection", () => {
  beforeEach(() => {
    mockSearchParamsValue = "incident=11";
    vi.stubGlobal(
      "WebSocket",
      class {
        close() {}
      },
    );
    vi.spyOn(apiModule, "apiGet").mockImplementation(async (path) => {
      if (path === "simulation/status") {
        return { status: "idle", scenario: "normal", tick_count: 0, speed: 1, started_at: null };
      }
      if (path.startsWith("incidents?")) {
        return {
          items: [
            { id: 11, incident_uid: "P5-INC-11", title: "Incident 11", status: "closed", severity: "low" },
            { id: 22, incident_uid: "P5-INC-22", title: "Incident 22", status: "closed", severity: "medium" },
            { id: 33, incident_uid: "P5-INC-33", title: "Incident 33", status: "closed", severity: "high" },
            { id: 44, incident_uid: "P5-INC-44", title: "Incident 44", status: "open", severity: "critical" },
          ],
          total: 4,
          page: 1,
          page_size: 50,
          has_next: false,
        };
      }
      if (path.startsWith("intelligence/assessment/")) {
        throw new apiModule.ApiError(404, "Assessment unavailable in unit test");
      }
      if (path.startsWith("response/actions?")) {
        return { items: [], total: 0, page: 1, page_size: 50, has_next: false };
      }
      return {};
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("tracks URL changes, manual overrides, URL removal default, and subsequent manual selection", async () => {
    const { rerender } = render(
      <SentinelProvider>
        <IntelligenceConsole />
      </SentinelProvider>,
    );

    const select = await screen.findByLabelText("Select Incident Under Investigation");
    await waitFor(() => expect((select as HTMLSelectElement).value).toBe("11"));
    await act(async () => {
      await Promise.resolve();
    });

    // Manual selection B while URL remains ?incident=11
    await act(async () => {
      fireEvent.change(select, { target: { value: "22" } });
      await Promise.resolve();
    });
    expect((select as HTMLSelectElement).value).toBe("22");

    // URL changes to ?incident=33 while mounted -> C becomes selected
    mockSearchParamsValue = "incident=33";
    await act(async () => {
      rerender(
        <SentinelProvider>
          <IntelligenceConsole />
        </SentinelProvider>,
      );
      await Promise.resolve();
    });
    await waitFor(() => expect((select as HTMLSelectElement).value).toBe("33"));

    // URL query removed -> default open incident (44) is restored
    mockSearchParamsValue = "";
    await act(async () => {
      rerender(
        <SentinelProvider>
          <IntelligenceConsole />
        </SentinelProvider>,
      );
      await Promise.resolve();
    });
    await waitFor(() => expect((select as HTMLSelectElement).value).toBe("44"));

    // Subsequent manual selection works normally
    await act(async () => {
      fireEvent.change(select, { target: { value: "22" } });
      await Promise.resolve();
    });
    expect((select as HTMLSelectElement).value).toBe("22");
  });
});
