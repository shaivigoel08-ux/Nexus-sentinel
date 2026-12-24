"use client";

import React from "react";
import { AlertTriangle, Inbox, Loader2, RefreshCw } from "lucide-react";
import { motion } from "framer-motion";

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
          {action && <div className="flex items-center gap-2">{action}</div>}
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
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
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
  healthy: "border-emerald-glow/35 bg-emerald-glow/10 text-emerald-glow",
  recovered: "border-emerald-glow/35 bg-emerald-glow/10 text-emerald-glow",
  completed: "border-emerald-glow/35 bg-emerald-glow/10 text-emerald-glow",
  approved: "border-emerald-glow/35 bg-emerald-glow/10 text-emerald-glow",
  idle: "border-border bg-elevated/70 text-muted",
  dismissed: "border-border bg-elevated/70 text-muted",
  suspicious: "border-amber-glow/40 bg-amber-glow/10 text-amber-glow",
  investigating: "border-amber-glow/40 bg-amber-glow/10 text-amber-glow",
  paused: "border-amber-glow/40 bg-amber-glow/10 text-amber-glow",
  open: "border-rose-glow/40 bg-rose-glow/10 text-rose-glow",
  isolated: "border-rose-glow/40 bg-rose-glow/10 text-rose-glow",
  contained: "border-violet-glow/40 bg-violet-glow/10 text-violet-glow",
  running: "border-cyan-glow/40 bg-cyan-glow/10 text-cyan-glow",
  recovering: "border-cyan-glow/40 bg-cyan-glow/10 text-cyan-glow",
  rejected: "border-rose-glow/40 bg-rose-glow/10 text-rose-glow",
  LOW: "border-emerald-glow/35 bg-emerald-glow/10 text-emerald-glow",
  MEDIUM: "border-amber-glow/40 bg-amber-glow/10 text-amber-glow",
  HIGH: "border-rose-glow/40 bg-rose-glow/10 text-rose-glow",
  CRITICAL: "border-rose-glow/60 bg-rose-glow/20 text-rose-glow",
};

export function Badge({ value, label }: { value: string; label?: string }) {
  const key = value?.toUpperCase?.() in badgeStyles ? value.toUpperCase() : value;
  return (
    <span className={`chip ${badgeStyles[key] || badgeStyles[value] || "border-border bg-elevated/70 text-muted"}`}>
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {label ?? value}
    </span>
  );
}

export function LoadingState({ label = "Loading live backend data..." }: { label?: string }) {
  return (
    <div className="flex min-h-[180px] flex-col items-center justify-center gap-3 text-muted">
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
    <div className="flex min-h-[180px] flex-col items-center justify-center gap-3 rounded-lg border border-rose-glow/30 bg-rose-glow/5 p-6 text-center">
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

export function EmptyState({ message = "No records match the current view." }: { message?: string }) {
  return (
    <div className="flex min-h-[140px] flex-col items-center justify-center gap-2 text-muted">
      <Inbox className="h-5 w-5 text-muted/60" />
      <p className="text-xs">{message}</p>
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
