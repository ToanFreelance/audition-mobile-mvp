import { memo, useSyncExternalStore } from "react";
import type { Direction } from "../game/types";

/** Shared, owner-established gameplay command artwork for solo and multiplayer HUD. */
type TokenProps = { direction: Direction; state: "normal" | "completed" | "reverse"; target: boolean; visualId: string };
function SvgCommandTokenVisual({ direction, state, target, visualId }: TokenProps) {
  const rotation = direction === "right" ? 0 : direction === "down" ? 90 : direction === "left" ? 180 : 270;
  const id = `command-token-${visualId.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
  const palette = state === "completed"
    ? { light: "#4ca255", mid: "#27713a", deep: "#06371c", edge: "#43ff88", glow: "#00ef67" }
    : state === "reverse"
      ? { light: "#98305f", mid: "#721332", deep: "#350716", edge: "#ff4ab0", glow: "#ff1593" }
      : { light: "#243378", mid: "#101d62", deep: "#020a3e", edge: "#29a8ff", glow: "#076bff" };

  return <svg className="command-token-visual" data-state={state} data-target={target} data-command-art="svg" viewBox="0 0 72 72" aria-hidden="true">
    <defs>
      <radialGradient id={`${id}-body`} cx="50%" cy="42%" r="62%"><stop offset="0" stopColor={palette.light} /><stop offset="52%" stopColor={palette.mid} /><stop offset="82%" stopColor={palette.deep} /><stop offset="100%" stopColor="#01040f" /></radialGradient>
      <linearGradient id={`${id}-rim`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#f8fbff" /><stop offset="22%" stopColor={palette.edge} /><stop offset="68%" stopColor={palette.edge} /><stop offset="100%" stopColor="#f8fbff" /></linearGradient>
      <clipPath id={`${id}-clip`}><circle cx="36" cy="36" r="32" /></clipPath>
      <filter id={`${id}-glow`} x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="2.4" /></filter>
      <filter id={`${id}-soft`} x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="1.25" /></filter>
      <filter id={`${id}-arrow`} x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur in="SourceAlpha" stdDeviation="0.7" result="blur" /><feFlood floodColor="#ffffff" floodOpacity="0.72" result="color" /><feComposite in="color" in2="blur" operator="in" result="halo" /><feMerge><feMergeNode in="halo" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
    </defs>
    <circle className="command-token-halo" cx="36" cy="36" r="34.5" fill="none" stroke={palette.glow} strokeWidth="2" opacity={target ? 0.68 : 0.48} filter={`url(#${id}-glow)`} />
    <circle cx="36" cy="36" r="34" fill="#010617" stroke={palette.glow} strokeWidth="1" opacity="0.92" />
    <circle cx="36" cy="36" r="32" fill={`url(#${id}-body)`} />
    <g clipPath={`url(#${id}-clip)`}><ellipse cx="36" cy="60" rx="26" ry="8" fill={palette.glow} opacity="0.8" filter={`url(#${id}-glow)`} /><path d="M12 26C21 10 51 9 60 26" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" opacity="0.12" filter={`url(#${id}-soft)`} /></g>
    <circle cx="36" cy="36" r="32" fill="none" stroke={`url(#${id}-rim)`} strokeWidth="1.8" />
    <g className="command-token-symbol" transform={`rotate(${rotation} 36 36)`} filter={`url(#${id}-arrow)`}><path d="M16 36H52M37 20.5L52.5 36L37 51.5" fill="none" stroke="#fff" strokeWidth="9.2" strokeLinecap="round" strokeLinejoin="round" /></g>
  </svg>;
}

// One versioned, lossless, pre-rasterized atlas from the exact SVG above.
// Keep desktop and unsupported/loading cases on the original SVG. No input
// handling, judgement, chart timing or size solver is involved.
const ATLAS_URL = "/command-token-atlas-v1.webp";
const PORTRAIT = "(max-width: 700px) and (orientation: portrait)";
const atlasListeners = new Set<() => void>();
let atlasImage: HTMLImageElement | null = null;
let atlasReady = false;
let portraitQuery: MediaQueryList | null = null;
function useAtlasOnPage(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  // Explicit SVG control arm for a developer's optional performance comparison.
  if (new URLSearchParams(window.location.search).get("arrowArt") === "svg") return false;
  portraitQuery ??= window.matchMedia(PORTRAIT);
  return portraitQuery.matches;
}
export function preloadCommandTokenAtlas(): void {
  if (!useAtlasOnPage() || atlasImage || typeof Image === "undefined") return;
  const image = new Image();
  atlasImage = image;
  function done() {
    if (image.naturalWidth !== 704 || image.naturalHeight !== 1056) return;
    atlasReady = true;
    for (const listener of atlasListeners) listener();
  }
  image.onload = () => {
    if (typeof image.decode === "function") void image.decode().then(done, () => {});
    else done();
  };
  image.src = ATLAS_URL;
}
function atlasSnapshot() { return atlasReady && useAtlasOnPage(); }
function serverAtlasSnapshot() { return false; }
function subscribeAtlas(listener: () => void) {
  atlasListeners.add(listener);
  preloadCommandTokenAtlas();
  const query = portraitQuery;
  const changed = () => { preloadCommandTokenAtlas(); listener(); };
  query?.addEventListener?.("change", changed);
  window.addEventListener("resize", changed);
  return () => {
    atlasListeners.delete(listener); query?.removeEventListener?.("change", changed);
    window.removeEventListener("resize", changed);
  };
}
function CommandTokenVisual(props: TokenProps) {
  const raster = useSyncExternalStore(subscribeAtlas, atlasSnapshot, serverAtlasSnapshot);
  if (!raster) return <SvgCommandTokenVisual {...props} />;
  const { direction, state, target } = props;
  const col = direction === "right" ? 0 : direction === "down" ? 1 : direction === "left" ? 2 : 3;
  const row = (state === "normal" ? 0 : state === "completed" ? 2 : 4) + Number(target);
  // Each 176x176 tile contains a 144x144 SVG core plus 16px of bleed.
  // Keep the layout box equal to the original 72-unit viewBox.
  return <span className="command-token-visual" data-state={state} data-target={target} data-command-art="atlas"
    aria-hidden="true" style={{ position: "relative", display: "block", width: "100%", height: "100%" }}>
    <span style={{
      position: "absolute", pointerEvents: "none", left: "-11.111111%", top: "-11.111111%",
      width: "122.222222%", height: "122.222222%", backgroundRepeat: "no-repeat",
      backgroundImage: `url(${ATLAS_URL})`, backgroundSize: "400% 600%",
      backgroundPosition: `${col * 100 / 3}% ${row * 20}%`,
    }} />
  </span>;
}

// The HUD clock updates each frame; artwork only depends on these scalar props.
export default memo(CommandTokenVisual);
