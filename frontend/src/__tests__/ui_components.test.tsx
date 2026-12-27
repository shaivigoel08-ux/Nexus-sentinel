import React from "react";
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import {
  Badge,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  KpiCard,
  LoadingState,
  PaginationBar,
  Tabs,
  UnauthorizedState,
} from "@/components/ui";

describe("Design system UI components", () => {
  it("renders KPI cards, badges, loading, empty, error, and unauthorized states", () => {
    render(
      <div>
        <KpiCard label="Network Health" value="94.5%" hint="120 healthy" tone="emerald" />
        <Badge value="SIMULATED_EXECUTED" />
        <LoadingState label="Syncing..." />
        <EmptyState message="Nothing here" />
      </div>,
    );
    expect(screen.getByText("Network Health")).toBeInTheDocument();
    expect(screen.getByText("94.5%")).toBeInTheDocument();
    expect(screen.getByText("SIMULATED_EXECUTED")).toBeInTheDocument();
    expect(screen.getByText("Syncing...")).toBeInTheDocument();
    expect(screen.getByText("Nothing here")).toBeInTheDocument();

    const onRetry = vi.fn();
    const onAuth = vi.fn();
    render(
      <div>
        <ErrorState message="Backend offline" onRetry={onRetry} />
        <UnauthorizedState onAuthenticate={onAuth} />
      </div>,
    );
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    fireEvent.click(screen.getByRole("button", { name: /configure analyst token/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onAuth).toHaveBeenCalledTimes(1);
  });

  it("handles Tabs, PaginationBar, and ConfirmDialog interactions", () => {
    const onTab = vi.fn();
    const onPage = vi.fn();
    const onConfirm = vi.fn();
    const onCancel = vi.fn();

    render(
      <div>
        <Tabs
          tabs={[
            { id: "a", label: "Tab A", count: 3 },
            { id: "b", label: "Tab B" },
          ]}
          active="a"
          onChange={onTab}
        />
        <PaginationBar page={2} pages={5} total={120} onPageChange={onPage} />
        <ConfirmDialog
          open={true}
          title="Approve Simulated Action"
          description="Confirm simulated execution"
          confirmLabel="Approve"
          onConfirm={onConfirm}
          onCancel={onCancel}
        />
      </div>,
    );

    fireEvent.click(screen.getByRole("tab", { name: /tab b/i }));
    expect(onTab).toHaveBeenCalledWith("b");

    fireEvent.click(screen.getByRole("button", { name: /next page/i }));
    expect(onPage).toHaveBeenCalledWith(3);

    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
