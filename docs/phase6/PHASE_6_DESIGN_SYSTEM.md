# NEXUS SENTINEL — Phase 6 Design System

## 1. Visual Direction
- **Dark-first SOC aesthetic**: Deep navy/charcoal surfaces (`void #05080f`, `surface #0a101b`, `panel #0e1625`, `elevated #131e30`, `border #1d2c44`).
- **Semantic accents**: Restrained cyan (`#22d3ee`), emerald (`#34d399`) for healthy/simulated-executed states, amber (`#fbbf24`) for warnings/suspicious/pending approvals, rose (`#fb7185`) for critical/prohibited/isolated states, and violet (`#a78bfa`) for simulated intelligence/audit metrics.
- **Typography**: `Inter` (`--font-sans`) for UI copy and `JetBrains Mono` (`--font-mono`) for identifiers, scores, timestamps, and network codes.

## 2. Reusable Primitives (`frontend/src/components/ui.tsx`)
- `PageHeader` & `Panel`: Consistent sector eyebrow, title, description, and action bar.
- `KpiCard`: Metric card with semantic tone indicator.
- `Badge`: Status/severity chip supporting Phase 1–5 statuses (`healthy`, `suspicious`, `isolated`, `NEW`..`CLOSED`, `PENDING_APPROVAL`, `SIMULATED_EXECUTED`, `ROLLED_BACK`, `direct_ioc_match`, `NORMAL`..`CRITICAL`).
- `Tabs` & `PaginationBar`: Accessible `role="tablist"` tabs and bounded pagination controls.
- `Modal`, `ConfirmDialog`, & `Drawer`: Keyboard-accessible (`Escape` to close, `role="dialog"`, `aria-modal="true"`) overlays for auth, destructive/lifecycle confirmations, and detail inspection.
- `LoadingState`, `ErrorState`, `UnauthorizedState`, `EmptyState`, & `ToastContainer`: Standardized async, auth-gate, and notification states.
