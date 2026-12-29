"use client";

import { useEffect, useRef, useState } from "react";
import type { ClockSyncEstimate } from "../../multiplayer/shared-clock";
import { usableWarmClock, type WarmClockEstimate } from "../../multiplayer/lobby-media-warmup";

/** Read-only provisional NTP samples. No CAS or epoch creation. Invalidation
 * survives the WAITING -> PRELOADING transition and browser interruptions. */
export function useLobbyClockWarmup(
  scope: string | null, enabled: boolean,
  sample: (signal?: AbortSignal) => Promise<ClockSyncEstimate>,
  policy: "periodic" | "once" = "periodic", triggerKey: string | null = null,
  ownerFence?: string | null,
) {
  const cached = useRef<WarmClockEstimate | null>(null);
  const requestOnce = useRef<(() => void) | null>(null);
  const [generation, setGeneration] = useState(0);
  const generationRef = useRef(0);
  const activeController = useRef<AbortController | null>(null);
  useEffect(() => {
    const invalidate = () => {
      generationRef.current += 1;
      activeController.current?.abort();
      cached.current = null;
      setGeneration(generationRef.current);
    };
    const restore = (event: PageTransitionEvent) => { if (event.persisted) invalidate(); };
    document.addEventListener("visibilitychange", invalidate);
    window.addEventListener("offline", invalidate);
    window.addEventListener("online", invalidate);
    window.addEventListener("pagehide", invalidate);
    window.addEventListener("pageshow", restore);
    return () => {
      document.removeEventListener("visibilitychange", invalidate);
      window.removeEventListener("offline", invalidate);
      window.removeEventListener("online", invalidate);
      window.removeEventListener("pagehide", invalidate);
      window.removeEventListener("pageshow", restore);
    };
  }, []);
  useEffect(() => {
    // Same room/actor text is not sufficient when a new mounted entry owns it.
    // Legacy callers omit this fence; ordinary scope invalidation is unchanged.
    activeController.current?.abort();
    cached.current = null;
  }, [scope, ownerFence]);
  useEffect(() => {
    if (!scope || !enabled || document.visibilityState !== "visible" || navigator.onLine === false) return;
    const controller = new AbortController();
    activeController.current = controller;
    const current = () => !controller.signal.aborted && generation === generationRef.current;
    let timer: number | null = null;
    let sampling = false;
    const refresh = async () => {
      timer = null;
      if (!current()) return;
      sampling = true;
      const sampledAtMs = performance.now();
      const sampledAtWallMs = Date.now();
      try {
        const estimate = await sample(controller.signal);
        if (current()) cached.current = { scope, estimate, sampledAtMs, sampledAtWallMs };
      } catch { if (current()) cached.current = null; }
      finally { sampling = false; }
      if (current() && policy === "periodic") timer = window.setTimeout(() => { void refresh(); }, 12_000);
    };
    const schedule = () => {
      if (sampling || timer !== null || !current()) return;
      if (policy === "once" && usableWarmClock(cached.current, scope, performance.now(), Date.now())) return;
      timer = window.setTimeout(() => { void refresh(); }, 800);
    };
    if (policy === "once") requestOnce.current = schedule;
    schedule();
    return () => {
      if (requestOnce.current === schedule) requestOnce.current = null;
      controller.abort();
      if (activeController.current === controller) activeController.current = null;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [scope, enabled, sample, generation, policy, ownerFence]);
  // WAITING -> frozen PRELOADING may request another sample if the previous
  // one expired; an existing valid, pending, or scheduled sample is reused.
  useEffect(() => { if (policy === "once") requestOnce.current?.(); }, [policy, triggerKey]);
  return cached;
}
