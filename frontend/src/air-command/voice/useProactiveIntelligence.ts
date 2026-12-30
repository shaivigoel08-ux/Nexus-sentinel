"use client";

import { useEffect, useRef } from "react";
import type { NotificationItem } from "@/types/sentinel";

/**
 * Opt-in proactive intelligence watcher.
 * Reads REAL WebSocket notifications from SentinelContext — never fabricates alerts,
 * respects user toggle, and rate-limits announcements to prevent spam.
 */
export function useProactiveIntelligence(
  enabled: boolean,
  notifications: NotificationItem[],
  onCriticalAlert: (item: NotificationItem) => void,
) {
  const seenIdsRef = useRef<Set<string>>(new Set());
  const primedRef = useRef(false);
  const lastSpokenAtRef = useRef(0);

  useEffect(() => {
    // Prime with existing historical notifications so we never spam on mount
    if (!primedRef.current) {
      for (const n of notifications) seenIdsRef.current.add(n.id);
      primedRef.current = true;
      return;
    }
    if (!enabled) {
      for (const n of notifications) seenIdsRef.current.add(n.id);
      return;
    }

    const now = Date.now();
    for (const n of notifications) {
      if (seenIdsRef.current.has(n.id)) continue;
      seenIdsRef.current.add(n.id);
      if (n.severity === "CRITICAL" && !n.read && now - lastSpokenAtRef.current > 25_000) {
        lastSpokenAtRef.current = now;
        onCriticalAlert(n);
        break;
      }
    }
  }, [enabled, notifications, onCriticalAlert]);
}
