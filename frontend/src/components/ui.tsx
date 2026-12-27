"use client";

import React, { useEffect } from "react";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Inbox,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldAlert,
  X,
} from "lucide-react";
import { motion } from "framer-motion";
import type { ToastMessage } from "@/contexts/SentinelContext";

export function Panel({
  title,
  subtitle,
  action,
  children,
  className = "",
  bodyClassName = "p-5",
}: {
  title?: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={`panel ${className}`}>
      {(title || action) && (
        <div className="panel-header">
          <div>
            {title && <h2 className="panel-title">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-[11px] text-muted">{subtitle}</p>}
          </div>
          {action && <div className="flex flex-wrap items-center gap-2">{action}</div>}
        </div>
      )}
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow: string;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
      <div>
        <p className="mb-1.5 font-mono text-[10px] uppercase tracking-[0.24em] text-cyan-glow/80">{eyebrow}</p>
        <h1 className="text-2xl font-semibold tracking-tight text-ice md:text-3xl">{title}</h1>
        <p className="mt-1.5 max-w-2xl text-sm text-muted">{description}</p>
      </div>
      {action && <div className="flex flex-wrap items-center gap-2">{action}</div>}
    </div>
  );
}

export function KpiCard({
  label,
  value,
  hint,
  tone = "cyan",
  icon,
}: {
  label: string;
  value: string | number;
  hint?: string;
  tone?: "cyan" | "emerald" | "amber" | "rose" | "violet";
  icon?: React.ReactNode;
}) {
  const tones = {
    cyan: "text-cyan-glow border-cyan-glow/30 bg-cyan-glow/10",
    emerald: "text-emerald-glow border-emerald-glow/30 bg-emerald-glow/10",
    amber: "text-amber-glow border-amber-glow/30 bg-amber-glow/10",
    rose: "text-rose-glow border-rose-glow/30 bg-rose-glow/10",
    violet: "text-violet-glow border-violet-glow/30 bg-violet-glow/10",
  };
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="panel relative overflow-hidden p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">{label}</p>
          <p className="mt-2 font-mono text-2xl font-semibold tracking-tight text-ice">{value}</p>
          {hint && <p className="mt-1 text-[11px] text-muted">{hint}</p>}
        </div>
        {icon && <div className={`rounded-lg border p-2 ${tones[tone]}`}>{icon}</div>}
      </div>
      <div className={`absolute inset-x-0 bottom-0 h-[2px] ${tones[tone].split(" ")[1]}`} />
    </motion.div>
  );
}

const badgeStyles: Record<string, string> = {
  OPTIMAL: "border-emerald-glow/35 bg-emerald-glow/10 text-emerald-glow",
  GUARDED: "border-cyan-glow/35 bg-cyan-glow/10 text-cyan-glow",
  healthy: "border-emerald-glow/35 bg-emerald-glow/10 text-emerald-glow",
  recovered: "border-emerald-glow/35 bg-emerald-glow/10 text-emerald-glow",
  resolved: "border-emerald-glow/35 bg-emerald-glow/10 text-emerald-glow",
  COMPLETED: "border-emerald-glow/35 bg-emerald-glow/10 text-emerald-glow",
  ACTIVE: "border-emerald-glow/35 bg-emerald-glow/10 text-emerald-glow",
  AWAITING_APPROVAL: "border-amber-glow/40 bg-amber-glow/10 text-amber-glow",
  PARTIAL_FAILURE: "border-rose-glow/40 bg-rose-glow/10 text-rose-glow",
  completed: "border-emerald-glow/35 bg-emerald-glow/10 text-emerald-glow",
  acknowledged: "border-cyan-glow/40 bg-cyan-glow/10 text-cyan-glow",
  threshold: "border-amber-glow/40 bg-amber-glow/10 text-amber-glow",
  signature: "border-rose-glow/40 bg-rose-glow/10 text-rose-glow",
  correlation: "border-violet-glow/40 bg-violet-glow/10 text-violet-glow",
  anomaly: "border-cyan-glow/40 bg-cyan-glow/10 text-cyan-glow",
  approved: "border-emerald-glow/35 bg-emerald-glow/10 text-emerald-glow",
  active: "border-emerald-glow/35 bg-emerald-glow/10 text-emerald-glow",
  permitted: "border-emerald-glow/35 bg-emerald-glow/10 text-emerald-glow",
  NORMAL: "border-emerald-glow/35 bg-emerald-glow/10 text-emerald-glow",
  RESOLVED: "border-emerald-glow/35 bg-emerald-glow/10 text-emerald-glow",
  SIMULATED_EXECUTED: "border-emerald-glow/35 bg-emerald-glow/10 text-emerald-glow",
  idle: "border-border bg-elevated/70 text-muted",
  dismissed: "border-border bg-elevated/70 text-muted",
  inactive: "border-border bg-elevated/70 text-muted",
  CLOSED: "border-border bg-elevated/70 text-muted",
  no_match: "border-border bg-elevated/70 text-muted",
  UNKNOWN: "border-border bg-elevated/70 text-muted",
  suspicious: "border-amber-glow/40 bg-amber-glow/10 text-amber-glow",
  investigating: "border-amber-glow/40 bg-amber-glow/10 text-amber-glow",
  INVESTIGATING: "border-amber-glow/40 bg-amber-glow/10 text-amber-glow",
  TRIAGED: "border-amber-glow/40 bg-amber-glow/10 text-amber-glow",
  CONTAINMENT_PENDING: "border-amber-glow/40 bg-amber-glow/10 text-amber-glow",
  PENDING_APPROVAL: "border-amber-glow/40 bg-amber-glow/10 text-amber-glow",
  paused: "border-amber-glow/40 bg-amber-glow/10 text-amber-glow",
  expired: "border-amber-glow/40 bg-amber-glow/10 text-amber-glow",
  restricted: "border-amber-glow/40 bg-amber-glow/10 text-amber-glow",
  LOW_WATCH: "border-cyan-glow/35 bg-cyan-glow/10 text-cyan-glow",
  ELEVATED: "border-amber-glow/40 bg-amber-glow/10 text-amber-glow",
  contextual_association: "border-amber-glow/40 bg-amber-glow/10 text-amber-glow",
  simulated_intelligence: "border-violet-glow/40 bg-violet-glow/10 text-violet-glow",
  open: "border-rose-glow/40 bg-rose-glow/10 text-rose-glow",
  NEW: "border-rose-glow/40 bg-rose-glow/10 text-rose-glow",
  compromised: "border-rose-glow/55 bg-rose-glow/20 text-rose-glow",
  isolated: "border-rose-glow/40 bg-rose-glow/10 text-rose-glow",
  quarantined: "border-violet-glow/50 bg-violet-glow/15 text-violet-glow",
  elevated: "border-cyan-glow/45 bg-cyan-glow/10 text-cyan-glow",
  standard: "border-border bg-elevated/70 text-muted",
  unblocked: "border-emerald-glow/35 bg-emerald-glow/10 text-emerald-glow",
  blocked: "border-rose-glow/40 bg-rose-glow/10 text-rose-glow",
  revoked: "border-rose-glow/40 bg-rose-glow/10 text-rose-glow",
  prohibited: "border-rose-glow/40 bg-rose-glow/10 text-rose-glow",
  FAILED: "border-rose-glow/40 bg-rose-glow/10 text-rose-glow",
  REJECTED: "border-rose-glow/40 bg-rose-glow/10 text-rose-glow",
  direct_ioc_match: "border-rose-glow/50 bg-rose-glow/15 text-rose-glow",
  contained: "border-violet-glow/40 bg-violet-glow/10 text-violet-glow",
  CONTAINED: "border-violet-glow/40 bg-violet-glow/10 text-violet-glow",
  ROLLED_BACK: "border-cyan-glow/40 bg-cyan-glow/10 text-cyan-glow",
  RECOVERY: "border-cyan-glow/40 bg-cyan-glow/10 text-cyan-glow",
  running: "border-cyan-glow/40 bg-cyan-glow/10 text-cyan-glow",
  recovering: "border-cyan-glow/40 bg-cyan-glow/10 text-cyan-glow",
  stopped: "border-border bg-elevated/70 text-muted",
  PASSED: "border-emerald-glow/45 bg-emerald-glow/15 text-emerald-glow",
  PARTIAL: "border-amber-glow/45 bg-amber-glow/15 text-amber-glow",
  IN_PROGRESS: "border-cyan-glow/40 bg-cyan-glow/10 text-cyan-glow",
  beginner: "border-emerald-glow/35 bg-emerald-glow/10 text-emerald-glow",
  intermediate: "border-cyan-glow/35 bg-cyan-glow/10 text-cyan-glow",
  advanced: "border-amber-glow/40 bg-amber-glow/10 text-amber-glow",
  expert: "border-rose-glow/45 bg-rose-glow/15 text-rose-glow",
  rejected: "border-rose-glow/40 bg-rose-glow/10 text-rose-glow",
  LOW: "border-emerald-glow/35 bg-emerald-glow/10 text-emerald-glow",
  MEDIUM: "border-amber-glow/40 bg-amber-glow/10 text-amber-glow",
  HIGH: "border-rose-glow/40 bg-rose-glow/10 text-rose-glow",
  CRITICAL: "border-rose-glow/60 bg-rose-glow/20 text-rose-glow",
};

export function Badge({ value, label }: { value: string; label?: string }) {
  const upper = value?.toUpperCase?.() ?? "";
  const cls = badgeStyles[value] || badgeStyles[upper] || "border-border bg-elevated/70 text-muted";
  return (
    <span className={`chip ${cls}`}>
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {label ?? value}
    </span>
  );
}

export function LoadingState({ label = "Loading live backend data..." }: { label?: string }) {
  return (
    <div className="flex min-h-[180px] flex-col items-center justify-center gap-3 text-muted" role="status">
      <Loader2 className="h-5 w-5 animate-spin text-cyan-glow" />
      <p className="font-mono text-xs tracking-wide">{label}</p>
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div
      className="flex min-h-[180px] flex-col items-center justify-center gap-3 rounded-lg border border-rose-glow/30 bg-rose-glow/5 p-6 text-center"
      role="alert"
    >
      <AlertTriangle className="h-5 w-5 text-rose-glow" />
      <p className="max-w-md text-sm text-rose-glow/90">{message}</p>
      {onRetry && (
        <button type="button" onClick={onRetry} className="btn-ghost mt-1">
          <RefreshCw className="h-3.5 w-3.5" /> Retry
        </button>
      )}
    </div>
  );
}

export function UnauthorizedState({
  message = "Analyst authentication is required to access this protected endpoint.",
  onAuthenticate,
}: {
  message?: string;
  onAuthenticate: () => void;
}) {
  return (
    <div
      className="flex min-h-[200px] flex-col items-center justify-center gap-3 rounded-lg border border-amber-glow/35 bg-amber-glow/5 p-6 text-center"
      role="alert"
    >
      <ShieldAlert className="h-6 w-6 text-amber-glow" />
      <p className="text-sm font-medium text-ice">Analyst Token Required</p>
      <p className="max-w-md text-xs text-muted">{message}</p>
      <button type="button" onClick={onAuthenticate} className="btn-primary mt-1">
        <KeyRound className="h-3.5 w-3.5" /> Configure Analyst Token
      </button>
    </div>
  );
}

export function EmptyState({ message = "No records match the current view." }: { message?: string }) {
  return (
    <div className="flex min-h-[140px] flex-col items-center justify-center gap-2 text-muted">
      <Inbox className="h-5 w-5 text-muted/60" />
      <p className="text-xs">{message}</p>
    </div>
  );
}

export function Tabs({
  tabs,
  active,
  onChange,
}: {
  tabs: Array<{ id: string; label: string; count?: number }>;
  active: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1 rounded-lg border border-border bg-elevated/40 p-1" role="tablist">
      {tabs.map((tab) => {
        const isSelected = tab.id === active;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isSelected}
            onClick={() => onChange(tab.id)}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
              isSelected
                ? "bg-cyan-glow/15 text-cyan-glow shadow-glow"
                : "text-muted hover:text-ice"
            }`}
          >
            <span>{tab.label}</span>
            {tab.count !== undefined && (
              <span className="rounded bg-void/70 px-1.5 py-0.5 font-mono text-[10px]">{tab.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function PaginationBar({
  page,
  pages,
  total,
  onPageChange,
}: {
  page: number;
  pages: number;
  total: number;
  onPageChange: (next: number) => void;
}) {
  if (pages <= 1 && total === 0) return null;
  return (
    <div className="flex items-center justify-between border-t border-border/70 px-4 py-3 text-xs text-muted">
      <span className="font-mono text-[11px]">
        Page {page} of {Math.max(1, pages)} · {total.toLocaleString()} total
      </span>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          className="btn-ghost px-2.5 py-1 text-[11px]"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          aria-label="Previous page"
        >
          <ChevronLeft className="h-3.5 w-3.5" /> Prev
        </button>
        <button
          type="button"
          className="btn-ghost px-2.5 py-1 text-[11px]"
          disabled={page >= pages}
          onClick={() => onPageChange(page + 1)}
          aria-label="Next page"
        >
          Next <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

export function Modal({
  open,
  title,
  subtitle,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div className="absolute inset-0 bg-void/80 backdrop-blur-sm" onClick={onClose} />
      <div className="panel relative z-10 w-full max-w-lg border-cyan-glow/30 bg-surface p-5 shadow-2xl">
        <div className="mb-4 flex items-start justify-between gap-3 border-b border-border/70 pb-3">
          <div>
            <h2 className="text-base font-semibold text-ice">{title}</h2>
            {subtitle && <p className="mt-0.5 text-xs text-muted">{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} className="rounded-md p-1 text-muted hover:text-ice" aria-label="Close modal">
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Confirm",
  tone = "primary",
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  tone?: "primary" | "danger" | "success";
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const btnCls = tone === "danger" ? "btn-danger" : tone === "success" ? "btn-success" : "btn-primary";
  return (
    <Modal open={open} title={title} onClose={onCancel}>
      <p className="text-sm leading-relaxed text-ice/90">{description}</p>
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" className="btn-ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button type="button" className={btnCls} onClick={onConfirm} disabled={busy}>
          {busy ? "Processing..." : confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

export function Drawer({
  open,
  title,
  subtitle,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label={title}>
      <div className="absolute inset-0 bg-void/75 backdrop-blur-sm" onClick={onClose} />
      <div className="relative z-10 flex h-full w-full max-w-xl flex-col border-l border-border bg-surface shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-border/70 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-ice">{title}</h2>
            {subtitle && <p className="mt-0.5 font-mono text-[11px] text-muted">{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} className="rounded-md p-1 text-muted hover:text-ice" aria-label="Close drawer">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  );
}

export function ToastContainer({
  toasts,
  onDismiss,
}: {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;
  const toneCls: Record<ToastMessage["tone"], string> = {
    success: "border-emerald-glow/40 bg-surface/95 text-emerald-glow",
    error: "border-rose-glow/40 bg-surface/95 text-rose-glow",
    warning: "border-amber-glow/40 bg-surface/95 text-amber-glow",
    info: "border-cyan-glow/40 bg-surface/95 text-cyan-glow",
  };
  return (
    <div className="fixed bottom-4 right-4 z-50 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`rounded-lg border p-3 shadow-xl backdrop-blur-md ${toneCls[t.tone]}`}>
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs font-semibold">{t.title}</p>
            <button type="button" onClick={() => onDismiss(t.id)} className="text-muted hover:text-ice" aria-label="Dismiss notification">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          {t.detail && <p className="mt-1 text-[11px] text-ice/80">{t.detail}</p>}
        </div>
      ))}
    </div>
  );
}

export function formatTime(value: string | null | undefined): string {
  if (!value) return "—";
  const normalized = /[zZ]|[+-]\d{2}:?\d{2}$/.test(value) ? value : `${value}Z`;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function formatNumber(value: number | null | undefined, digits = 0): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return value.toLocaleString(undefined, { maximumFractionDigits: digits });
}
