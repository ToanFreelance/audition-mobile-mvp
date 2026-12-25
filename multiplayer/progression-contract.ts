/* DM22 P0 isolated contract; not a product route or authorization implementation. */
export const PROGRESSION_VERSION = 1 as const;
const I64_MAX = BigInt("9223372036854775807");
type Json = Record<string, unknown>;
const record = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const keys = (v: Json, expected: readonly string[]) =>
  Object.keys(v).length === expected.length && expected.every(k => Object.prototype.hasOwnProperty.call(v,k));
export const parseAccountLevel = (v: unknown): number | null =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 1 && v <= 100 ? v : null;
export function threshold(level: number): bigint {
  if (parseAccountLevel(level) === null) throw new RangeError("Invalid account Level");
  const l=BigInt(level);
  return BigInt(50)*l*(l-BigInt(1));
}
export function deriveAccountLevel(exp: bigint): number {
  if (exp < BigInt(0) || exp > I64_MAX) throw new RangeError("Invalid lifetime EXP");
  let lo=1,hi=100;
  while (lo<hi) {
    const mid=Math.ceil((lo+hi)/2);
    if (threshold(mid)<=exp) lo=mid; else hi=mid-1;
  }
  return lo;
}
function decimalI64(v: unknown): v is string {
  return typeof v === "string" && /^(0|[1-9][0-9]{0,18})$/.test(v) && BigInt(v)<=I64_MAX;
}
export type OwnProgression = Readonly<{ version: 1; accountLevel: number; totalExp: string; coin: string; gem: "0" }>;
/** Decode only an own RPC read returned via the same verified server session. */
export function parseOwnProgression(v: unknown): OwnProgression | null {
  if (!record(v) || !keys(v,["version","accountLevel","totalExp","coin","gem"]) || v.version!==1 ||
      parseAccountLevel(v.accountLevel)===null || !decimalI64(v.totalExp) || !decimalI64(v.coin) || v.gem!=="0") return null;
  if (deriveAccountLevel(BigInt(v.totalExp))!==v.accountLevel) return null;
  return Object.freeze({version:1,accountLevel:v.accountLevel as number,totalExp:v.totalExp,coin:v.coin,gem:"0"});
}
export type PublicProgression=Readonly<{ accountLevel: number }>;
// Only server-confirmed frozen metadata may reach this function. Historical absent => name-only.
// Never derive from gameplay level or a missing/malformed value; no wallet/ID in this projection.
export function frozenHeadplate(v: unknown, displayName: string): Readonly<{displayName:string;accountLevel?:number}> {
  if (!record(v) || !keys(v,["accountLevel"])) return Object.freeze({displayName});
  const accountLevel=parseAccountLevel(v.accountLevel);
  return accountLevel===null ? Object.freeze({displayName}) : Object.freeze({displayName,accountLevel});
}
export function publicProgression(v: unknown): PublicProgression | null {
  const accountLevel=parseAccountLevel(v);
  return accountLevel===null ? null : Object.freeze({accountLevel});
}
