import styles from "./StageLaunchArtwork.module.css";

export type LoadingArtworkVariant = "yuna"|"group";
export function chooseLoadingArtwork(random:()=>number=Math.random):LoadingArtworkVariant {
  return random()<.5?"yuna":"group";
}
export default function StageLaunchArtwork({variant="yuna"}:{variant?:LoadingArtworkVariant}={}) {
  return <div className={styles.backdrop} data-loading-artwork={variant} data-testid="dance-up-launch-artwork" aria-hidden="true"/>;
}
