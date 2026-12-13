import { useId, useSyncExternalStore } from "react";
import styles from "./WaitingRoomPanel.module.css";

const equalizer = [
  [[5,0],[10,.15],[14,.3],[8,.45],[15,.2],[10,.55]],
  [[10,.35],[15,.1],[8,.4],[14,.25],[10,.5],[5,.05]],
] as const;

function subscribeToVisibility(notify: () => void) {
  document.addEventListener("visibilitychange", notify);
  return () => document.removeEventListener("visibilitychange", notify);
}
const isHidden = () => document.hidden;
const serverVisible = () => false;

// Decorative only: locally drawn from the approved notched-frame design.
export default function GoldenWaitingDockSkin() {
  const instance = useId();
  const hidden = useSyncExternalStore(subscribeToVisibility, isHidden, serverVisible);
  const id = (part: string) => instance + "-" + part;
  const paint = (part: string) => "url(#" + id(part) + ")";
  const shell = "M24 19h92c16 0 22-16 40-16h78c18 0 24 16 40 16h92a20 20 0 0 1 20 20v201a20 20 0 0 1-20 20H24a20 20 0 0 1-20-20V39a20 20 0 0 1 20-20Z";
  const inner = "M26 23h92c15 0 22-16 39-16h76c17 0 24 16 39 16h92a16 16 0 0 1 16 16v199a16 16 0 0 1-16 16H26a16 16 0 0 1-16-16V39a16 16 0 0 1 16-16Z";
  const bars = (side: number) => equalizer[side].map(([height, delay], i) => (
    <i className={styles.animatedEqualizerBar} key={i} style={{height, animationDelay: delay + "s"}} />
  ));
  return <span className={styles.dockDecoration} data-testid="waiting-room-hud-skin" data-motion-paused={hidden} aria-hidden="true">
    <svg className={styles.goldenDockMaterial} viewBox="0 0 390 264" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id={id("body")} cx=".50" cy=".27" r=".76">
          <stop stopColor="#302067" stopOpacity=".76"/><stop offset=".53" stopColor="#141038" stopOpacity=".79"/><stop offset="1" stopColor="#09071D" stopOpacity=".83"/>
        </radialGradient>
        <radialGradient id={id("gold")} cx=".50" cy=".31" r=".35">
          <stop stopColor="#FBBF24" stopOpacity=".16"/><stop offset="1" stopColor="#FBBF24" stopOpacity="0"/>
        </radialGradient>
        <radialGradient id={id("cyan")} cx=".10" cy=".16" r=".38">
          <stop stopColor="#38BDF8" stopOpacity=".24"/><stop offset="1" stopColor="#38BDF8" stopOpacity="0"/>
        </radialGradient>
        <radialGradient id={id("pink")} cx=".90" cy=".16" r=".40">
          <stop stopColor="#E879F9" stopOpacity=".24"/><stop offset="1" stopColor="#E879F9" stopOpacity="0"/>
        </radialGradient>
        <linearGradient id={id("neon")} x1="0" x2="1" y1="0" y2="1">
          <stop stopColor="#38BDF8"/><stop offset=".35" stopColor="#818CF8"/><stop offset=".72" stopColor="#E879F9"/><stop offset="1" stopColor="#38BDF8"/>
        </linearGradient>
      </defs>
      <path d={shell} fill={paint("body")}/>
      <path d={shell} fill={paint("gold")}/>
      <path d={shell} fill={paint("cyan")}/>
      <path d={shell} fill={paint("pink")}/>
      <path className={styles.vectorDockHalo} d={shell} fill="none" stroke={paint("neon")}/>
      <path className={styles.vectorDockRail} d={shell} fill="none" stroke={paint("neon")}/>
      <path className={styles.orbitCyanBeam} d={shell} pathLength="1000" fill="none" stroke="#38bdf8" />
      <path className={styles.orbitPinkBeam} d={shell} pathLength="1000" fill="none" stroke="#e879f9" />
      <path className={styles.orbitCyanCore} d={shell} pathLength="1000" fill="none" stroke="#fff" />
      <path className={styles.orbitPinkCore} d={shell} pathLength="1000" fill="none" stroke="#fff" />
      <path className={styles.vectorDockLiner} d={inner} fill="none" stroke="#D2BCFF"/>
    </svg>
    <span className={styles.goldenDockCrest}>
      <span className={styles.animatedEqualizer}>{bars(0)}</span>
      <svg className={styles.animatedCrestMark} viewBox="0 0 36 28" focusable="false">
        <defs><linearGradient id={id("crest")} x2="1" y2="1">
          <stop stopColor="#fff"/><stop offset=".45" stopColor="#67e8f9"/><stop offset="1" stopColor="#e879f9"/>
        </linearGradient></defs>
        <path d="M18.5 2L7 25H13.2L15.4 19.8H23.1L24.7 25H30.5L23.2 2H18.5ZM17.3 15.2L20.1 8.4L21.9 15.2H17.3Z" fill={paint("crest")} />
        <path d="M4 17.5C11 13.5 24 11.5 33 13.5" fill="none" stroke="#38bdf8" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
      <span className={styles.animatedEqualizer}>{bars(1)}</span>
    </span>
  </span>;
}
