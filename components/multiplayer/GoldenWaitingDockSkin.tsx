import { useId } from "react";
import styles from "./WaitingRoomPanel.module.css";

// Decorative only: locally drawn from the approved notched-frame design.
export default function GoldenWaitingDockSkin() {
  const instance = useId();
  const id = (part: string) => instance + "-" + part;
  const paint = (part: string) => "url(#" + id(part) + ")";
  const shell = "M24 19h92c16 0 22-16 40-16h78c18 0 24 16 40 16h92a20 20 0 0 1 20 20v201a20 20 0 0 1-20 20H24a20 20 0 0 1-20-20V39a20 20 0 0 1 20-20Z";
  const inner = "M26 23h92c15 0 22-16 39-16h76c17 0 24 16 39 16h92a16 16 0 0 1 16 16v199a16 16 0 0 1-16 16H26a16 16 0 0 1-16-16V39a16 16 0 0 1 16-16Z";
  return <>
    <svg className={styles.goldenDockMaterial} viewBox="0 0 390 264" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id={id("body")} cx=".50" cy=".27" r=".76">
          <stop stopColor="#302067"/><stop offset=".53" stopColor="#141038"/><stop offset="1" stopColor="#09071D"/>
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
      <path className={styles.vectorDockLiner} d={inner} fill="none" stroke="#D2BCFF"/>
    </svg>
    <span className={styles.goldenDockCrest} aria-hidden="true"><i/>A<i/></span>
  </>;
}
