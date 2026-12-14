import { useId } from "react";

/** Decorative only. The adjacent text supplies the currency and balance state. */
export default function CurrencyIcon({ kind, size = 18 }: { kind: "coin" | "gem"; size?: number }) {
  const finish = useId();
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {kind === "coin" ? (
        <>
          <defs>
            <linearGradient id={finish} x2=".35" y2="1">
              <stop stopColor="#fffcd1" />
              <stop offset=".42" stopColor="#ffe95e" />
              <stop offset="1" stopColor="#ff9c1c" />
            </linearGradient>
          </defs>
          <circle cx="12" cy="12" r="11" fill={`url(#${finish})`} stroke="#ffdb6b" />
          <circle cx="12" cy="12" r="8.5" fill="#ffac0b" stroke="#ce6509" />
          <path fill="#c9680b" d="m12 6 2.1 4.4 4.9.7-3.5 3.4.8 4.9-4.3-2.3-4.3 2.3.8-4.9L5 11.1l4.9-.7Z" />
          <path fill="#fff9ab" d="m12 5 2.1 4.4 4.9.7-3.5 3.4.8 4.9-4.3-2.3-4.3 2.3.8-4.9L5 10.1l4.9-.7Z" />
          <path d="M4 7a9.5 9.5 0 0 1 6-4.3" fill="none" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" />
        </>
      ) : (
        <>
          <defs>
            <linearGradient id={finish} x2="0" y2="1">
              <stop stopColor="#a9faff" />
              <stop offset=".4" stopColor="#d58cff" />
              <stop offset="1" stopColor="#7130ee" />
            </linearGradient>
          </defs>
          <path d="M1 9 6 3h12l5 6-11 13Z" fill={`url(#${finish})`} stroke="#ead3ff" strokeLinejoin="round" />
          <path d="m1 9 6 1 5 12Z" fill="#7331c9" />
          <path d="m23 9-6 1-5 12Z" fill="#5122bb" />
          <path d="M6 3h12l-1 7-5-6-5 6Z" fill="#a554ff" />
          <path d="M7 10h10l-5 12Z" fill="#d8a0ff" fillOpacity=".55" />
          <path d="m1 9 6 1h10l6-1M6 3l1 7 5-6 5 6 1-7" fill="none" stroke="#f8edff" />
          <path d="m1 9 5-6 1 7Z" fill="#97fcff" />
        </>
      )}
    </svg>
  );
}
