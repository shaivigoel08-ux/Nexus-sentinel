# NEXUS SENTINEL — Phase 6 Security & Accessibility

## 1. Security Controls
- **In-Memory Analyst Token**: `analystToken` (`X-Analyst-Token`) is stored exclusively in React state (`SentinelContext`), never in `localStorage`, `sessionStorage`, or source code.
- **Fail-Closed Auth Handling**: Protected Phase 5 views render `UnauthorizedState` on missing token or `401`/`403`/`503` responses without bypassing backend auth.
- **No Unsafe HTML Injection**: All backend text (titles, notes, explanations, IOC values) is rendered as escaped React text nodes; `next.config.ts` retains `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and `Referrer-Policy: strict-origin-when-cross-origin`.
- **Simulated-Only Guarantees**: `DefensiveResponsePage` displays a prominent `SIMULATED ONLY` banner, gates approve/reject/rollback behind `ConfirmDialog`, and never issues infrastructure-modifying commands.

## 2. Accessibility & Responsiveness
- Responsive sidebar + mobile slide-over drawer with `aria-label` controls.
- Keyboard-accessible `Modal`, `ConfirmDialog`, and `Drawer` (`Escape` key dismissal, `role="dialog"`, `aria-modal="true"`).
- `role="status"` on `LoadingState`, `role="alert"` on `ErrorState`/`UnauthorizedState`, `role="tablist"`/`aria-selected` on `Tabs`, and `aria-live="polite"` on `ToastContainer`.
- Responsive tables (`overflow-x-auto`) and grid layouts across mobile, tablet, and desktop breakpoints.
