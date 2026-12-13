import { useId } from "react";
import styles from "./WaitingRoomPanel.module.css";

// Layered DEV02 paint only: one decorative shell with no fixed roster or state.
export default function GoldenWaitingDockSkin(){
 const instance = useId();
 const id = (part: string) => instance + "-" + part;
 const paint = (part: string) => "url(#" + id(part) + ")";
 const shell="M391 1h69c37 0 54 10 72 19 11 6 28 7 48 7h198c37 0 65 27 65 64v336c0 34-28 61-65 61H640c-59 0-100 0-125 1l-13 5H344l-15-5H65c-36 0-64-27-64-63V92c0-38 28-65 64-65h194c29 0 46-2 57-9C339 5 364 1 391 1Z";
const liner="M391 8h69c32 0 50 9 67 17 12 6 32 9 53 9h198c32 0 58 24 58 57v335c0 30-25 55-58 55H647c-64 0-102 0-132 1l-14 5H346l-15-5H65c-32 0-57-24-57-56V92c0-33 25-58 57-58h194c29 0 47-2 61-10 20-11 44-16 71-16Z";
return <>
 <svg className={styles.goldenDockMaterial} viewBox="0 0 844 495" preserveAspectRatio="none" aria-hidden="true"><defs>
  <clipPath id={id("dockFaceMask")}><path d={shell}/></clipPath>
  <linearGradient id={id("dockBody")} x1="0" x2=".87" y1="0" y2="1"><stop stopColor="var(--wr-dock-bg)"/><stop offset=".48" stopColor="#0d0f35"/><stop offset="1" stopColor="#11163c"/></linearGradient>
  <linearGradient id={id("dockTopBevel")} x1="0" x2="0" y1="0" y2="1"><stop stopColor="#4269f8" stopOpacity=".42"/><stop offset=".40" stopColor="#4727ab" stopOpacity=".15"/><stop offset="1" stopColor="#4a29c2" stopOpacity="0"/></linearGradient>
  <linearGradient id={id("dockSideBevel")} x1="0" x2="1" y1="0" y2="0"><stop stopColor="#6473ff" stopOpacity=".27"/><stop offset=".045" stopColor="#5944de" stopOpacity="0"/><stop offset=".955" stopColor="#5944de" stopOpacity="0"/><stop offset="1" stopColor="#6178ff" stopOpacity=".28"/></linearGradient>
  <linearGradient id={id("dockUnderBevel")} x1="0" x2="0" y1="0" y2="1"><stop stopColor="#426df5" stopOpacity="0"/><stop offset=".74" stopColor="#3c57d5" stopOpacity=".07"/><stop offset="1" stopColor="#4869ed" stopOpacity=".29"/></linearGradient>
  <linearGradient id={id("dockEdge")} x1="17" x2="828" y1="24" y2="492" gradientUnits="userSpaceOnUse"><stop stopColor="#779ff7"/><stop offset=".20" stopColor="#ad6af4"/><stop offset=".48" stopColor="#6487fc"/><stop offset=".72" stopColor="#6174f5"/><stop offset="1" stopColor="#6964fa"/></linearGradient>
  <linearGradient id={id("dockLiner")} x1="0" x2="1" y1="0" y2="1"><stop stopColor="#c781f7"/><stop offset=".56" stopColor="#456ee8"/><stop offset="1" stopColor="#be56fa"/></linearGradient>
  <radialGradient id={id("dockPink")}><stop stopColor="#fb85fb" stopOpacity=".91"/><stop offset=".34" stopColor="#ce40f7" stopOpacity=".5"/><stop offset="1" stopColor="#af24ed" stopOpacity="0"/></radialGradient>
  <radialGradient id={id("dockBlue")}><stop stopColor="#99ebff" stopOpacity=".93"/><stop offset=".38" stopColor="#477fff" stopOpacity=".53"/><stop offset="1" stopColor="#3662f4" stopOpacity="0"/></radialGradient>
  <radialGradient id={id("dockWhite")}><stop stopColor="#fff7ff"/><stop offset=".46" stopColor="#ffcffa" stopOpacity=".73"/><stop offset="1" stopColor="#f378ee" stopOpacity="0"/></radialGradient>
  <mask id={id("dockSparkMask")} maskUnits="userSpaceOnUse" x="0" y="0" width="844" height="495" style={{maskType:'alpha'}}>
    <ellipse cx="156" cy="27" rx="87" ry="8" fill={paint("dockWhite")}/><ellipse cx="665" cy="27" rx="81" ry="9" fill={paint("dockWhite")}/>
    <ellipse cx="3" cy="143" rx="8" ry="42" fill={paint("dockWhite")}/><ellipse cx="842" cy="422" rx="10" ry="38" fill={paint("dockWhite")}/>
    <ellipse cx="209" cy="484" rx="61" ry="9" fill={paint("dockWhite")}/><ellipse cx="649" cy="484" rx="81" ry="10" fill={paint("dockWhite")}/>
  </mask>
  <linearGradient id={id("dockPlinth")} x1="334" x2="512" y1="0" y2="0" gradientUnits="userSpaceOnUse"><stop stopColor="#3866ee"/><stop offset=".25" stopColor="#4abffd"/><stop offset=".51" stopColor="#a0f7ff"/><stop offset=".74" stopColor="#39c3fd"/><stop offset="1" stopColor="#3e6cf9"/></linearGradient>
 </defs>
 <path d={shell} fill={paint("dockBody")}/>
 <g clipPath={paint("dockFaceMask")}>
   <path d="M0 0h844v96C802 49 759 43 724 43H578c-55 0-79-26-128-26h-47c-60 0-64 24-153 24H99C48 42 24 59 0 96Z" fill={paint("dockTopBevel")}/>
   <path d="M0 87Q0 29 65 27Q10 54 10 102v316q0 38 50 69Q0 485 0 426Zm844 0q0-58-65-60 55 27 55 75v316q0 38-50 69 60-2 60-61Z" fill={paint("dockSideBevel")}/>
   <path d="M0 431q42 41 128 42h173q28 0 57 9h127c23 0 40-8 64-8h158q94 0 137-43v64H0Z" fill={paint("dockUnderBevel")}/>
   <ellipse cx="151" cy="26" rx="109" ry="13" fill={paint("dockPink")}/><ellipse cx="675" cy="27" rx="101" ry="17" fill={paint("dockPink")}/>
   <ellipse cx="207" cy="486" rx="104" ry="18" fill={paint("dockPink")}/><ellipse cx="649" cy="486" rx="102" ry="17" fill={paint("dockPink")}/>
   <ellipse cx="2" cy="148" rx="19" ry="60" fill={paint("dockPink")}/><ellipse cx="841" cy="414" rx="23" ry="54" fill={paint("dockPink")}/>
   <ellipse cx="422" cy="490" rx="78" ry="13" fill={paint("dockBlue")}/>
   <ellipse cx="26" cy="97" rx="30" ry="53" fill={paint("dockBlue")}/><ellipse cx="820" cy="98" rx="32" ry="45" fill={paint("dockBlue")}/>
   <ellipse cx="25" cy="426" rx="27" ry="36" fill={paint("dockPink")}/><ellipse cx="819" cy="421" rx="35" ry="48" fill={paint("dockPink")}/>
 </g>
 <path className={styles.vectorDockLiner} d={liner} fill="none" stroke={paint("dockLiner")}/>
 <path className={styles.vectorDockRail} d={shell} fill="none" stroke={paint("dockEdge")}/>
 <path className={styles.vectorDockSpark} d={shell} fill="none" stroke="#ffaefb" mask={paint("dockSparkMask")}/>
 <path className={styles.vectorDockPlinth} d="M338 481h168l-12 10H350Z" fill="#0a66ae" fillOpacity=".32" stroke={paint("dockPlinth")}/>
 <path className={styles.vectorDockPlinthInset} d="M358 484h128l-6 4H364Z" fill="none" stroke={paint("dockPlinth")}/>
 </svg>
 <span className={styles.goldenDockCrest} aria-hidden="true"><i/>A<i/></span>
</>}
