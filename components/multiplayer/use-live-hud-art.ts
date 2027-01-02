import { useEffect, useState } from "react";
import { readLiveHudArt } from "../diagnostics/performance-diagnostics-opt-in";

/** Presentation only. Never owns clocks, input, or a load barrier. */
export function useLiveHudArt(diagnostics: boolean, active: boolean) {
  const [mode, setMode] = useState({ glow: false, keys: false, instantDpad: false });
  useEffect(() => {
    const arm = readLiveHudArt(diagnostics);
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(max-width: 700px) and (orientation: portrait)");
    const sync = () => {
      const portrait = mq.matches;
      const glow = portrait && (arm === "cache" || arm === "both" || arm === "instant");
      const keys = portrait && diagnostics && !document.hidden && (arm === "keys" || arm === "both" || arm === "instant");
      const instantDpad = keys && arm === "instant";
      setMode(old => old.glow === glow && old.keys === keys && old.instantDpad === instantDpad
        ? old : { glow, keys, instantDpad });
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
  return { glow: mode.glow, keys: diagnostics && active && mode.keys,
    instantDpad: diagnostics && active && mode.instantDpad };
}
