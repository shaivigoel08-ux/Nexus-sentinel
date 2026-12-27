import "@testing-library/jest-dom/vitest";
import React from "react";
import { vi } from "vitest";

// Mock next/link and next/navigation for isolated page testing
vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) =>
    React.createElement("a", { href, ...props }, children),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

// Mock Recharts ResponsiveContainer so JSDOM renders charts without zero-width warnings
vi.mock("recharts", async () => {
  const actual = await vi.importActual<typeof import("recharts")>("recharts");
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: React.ReactNode }) =>
      React.createElement("div", { style: { width: 600, height: 240 } }, children),
  };
});

// Mock Cytoscape in JSDOM where HTMLCanvasElement 2D context is not implemented
vi.mock("cytoscape", () => ({
  default: () => ({
    on: () => {},
    destroy: () => {},
    zoom: () => 1,
    width: () => 800,
    height: () => 560,
    fit: () => {},
    batch: (fn: () => void) => fn(),
    add: () => {},
    nodes: () => ({ forEach: () => {} }),
    elements: () => ({ unselect: () => {} }),
    edges: () => ({ removeClass: () => {}, forEach: () => {} }),
    $id: () => ({ length: 0, select: () => {}, connectedEdges: () => ({ addClass: () => {} }) }),
  }),
}));
