import styles from "./WaitingRoomPanel.module.css";

// Decorative only. The canonical dock retains all interaction and data.
export default function GoldenWaitingDockSkin(){const shell="M391 1h69c37 0 54 10 72 19 11 6 28 7 48 7h198c37 0 65 27 65 64v336c0 34-28 61-65 61H640c-59 0-100 0-125 1l-13 5H344l-15-5H65c-36 0-64-27-64-63V92c0-38 28-65 64-65h194c29 0 46-2 57-9C339 5 364 1 391 1Z";
return <>
 <svg className={styles.goldenDockMaterial} viewBox="0 0 844 495" preserveAspectRatio="none" aria-hidden="true">
  <defs><linearGradient id="dockBody" x1="0" x2=".87" y1="0" y2="1"><stop stopColor="var(--wr-dock-bg)"/><stop offset=".48" stopColor="#0d0f35"/><stop offset="1" stopColor="#11163c"/></linearGradient>
  <clipPath id="dockFaceMask"><path d={shell}/></clipPath>
  <linearGradient id="dockTopBevel" x1="0" x2="0" y1="0" y2="1"><stop stopColor="#4269f8" stopOpacity=".42"/><stop offset=".40" stopColor="#4727ab" stopOpacity=".15"/><stop offset="1" stopColor="#4a29c2" stopOpacity="0"/></linearGradient>
  <linearGradient id="dockSideBevel" x1="0" x2="1" y1="0" y2="0"><stop stopColor="#6473ff" stopOpacity=".27"/><stop offset=".045" stopColor="#5944de" stopOpacity="0"/><stop offset=".955" stopColor="#5944de" stopOpacity="0"/><stop offset="1" stopColor="#6178ff" stopOpacity=".28"/></linearGradient>
  <linearGradient id="dockUnderBevel" x1="0" x2="0" y1="0" y2="1"><stop stopColor="#426df5" stopOpacity="0"/><stop offset=".74" stopColor="#3c57d5" stopOpacity=".07"/><stop offset="1" stopColor="#4869ed" stopOpacity=".29"/></linearGradient>
</defs>
  <path d={shell} fill="url(#dockBody)"/>
  <g clipPath="url(#dockFaceMask)">
   <path d="M0 0h844v96C802 49 759 43 724 43H578c-55 0-79-26-128-26h-47c-60 0-64 24-153 24H99C48 42 24 59 0 96Z" fill="url(#dockTopBevel)"/>
   <path d="M0 87Q0 29 65 27Q10 54 10 102v316q0 38 50 69Q0 485 0 426Zm844 0q0-58-65-60 55 27 55 75v316q0 38-50 69 60-2 60-61Z" fill="url(#dockSideBevel)"/>
   <path d="M0 431q42 41 128 42h173q28 0 57 9h127c23 0 40-8 64-8h158q94 0 137-43v64H0Z" fill="url(#dockUnderBevel)"/>
  </g>
 </svg>
 <span className={styles.goldenDockFrame} aria-hidden="true"/>
</>}