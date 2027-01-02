import { useEffect, useState } from "react";
import { readLiveHudArt } from "../diagnostics/performance-diagnostics-opt-in";

/** Presentation only. Never owns clocks, input, or a load barrier. */
export function useLiveHudArt(diagnostics: boolean, active: boolean) {
  const [mode, setMode] = useState({ glow: false, keys: false, instantDpad: false, haloDpad: false });
  useEffect(() => {
    const arm = readLiveHudArt(diagnostics);
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(max-width: 700px) and (orientation: portrait)");
    const sync = () => {
      const portrait = mq.matches;
      const glow = portrait && (arm === "cache" || arm === "both" || arm === "instant" || arm === "halo");
      const keys = portrait && !document.hidden && (arm === "halo" || (diagnostics && (arm === "keys" || arm === "both" || arm === "instant")));
      const instantDpad = keys && (arm === "instant" || arm === "halo");
      const haloDpad = keys && arm === "halo";
      setMode(old => old.glow === glow && old.keys === keys && old.instantDpad === instantDpad && old.haloDpad === haloDpad
        ? old : { glow, keys, instantDpad, haloDpad });
    };
    sync();
    mq.addEventListener?.("change", sync);
    window.addEventListener("resize", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      mq.removeEventListener?.("change", sync);
      window.removeEventListener("resize", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [diagnostics]);
  const enabled = active && (diagnostics || mode.haloDpad);
  return { glow: mode.glow, keys: enabled && mode.keys,
    instantDpad: enabled && mode.instantDpad,
    haloDpad: enabled && mode.haloDpad };
}
