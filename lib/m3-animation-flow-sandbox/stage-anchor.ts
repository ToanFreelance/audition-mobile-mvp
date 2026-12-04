export type RootFrame = { x: number; z: number; yaw: number };
export const wrapYaw = (radians: number) => Math.atan2(Math.sin(radians), Math.cos(radians));
export const ease = (t: number) => t*t*(3 - 2*t);

/** Residualize off-centre source endpoints offline. Preserve lateral travel,
 * the smooth nonlinear trajectory and the integer number of authored spins.
 * No runtime position clamp, no root reset and no camera compensation. */
export function anchorPlacement(path: readonly RootFrame[]) {
  if (path.length < 2) throw new Error("Stage placement needs two endpoints");
  const first = path[0], last = path[path.length-1];
  let unwrapped = 0;
  const yaw = path.map((f, i) => i ? (unwrapped += wrapYaw(f.yaw - path[i-1].yaw)) : 0);
  const final = yaw.at(-1)!;
  const yawResidual = wrapYaw(final);
  const cos = Math.cos(first.yaw), sin = Math.sin(first.yaw);
  return path.map((frame,i) => {
    const t = ease(i/(path.length-1));
    const x = frame.x - first.x - (last.x - first.x)*t;
    const z = frame.z - first.z - (last.z - first.z)*t;
    return { x: x*cos-z*sin, z: x*sin+z*cos, yaw: yaw[i] - yawResidual*t };
  });
}
