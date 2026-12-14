"use client";

import Image from "next/image";
import { useState, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { textFieldFocus } from "../textFieldFocus";
import styles from "./AccountAuthScreen.module.css";

type Glyph = "mail" | "lock" | "mailLock" | "eye" | "send" | "person" | "arrow" | "play";

export function EntryGlyph({ kind }: { kind: Glyph }) {
  const strokes: Record<Glyph, ReactNode> = {
    mail: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m4 7 8 6 8-6" /></>,
    mailLock: <><path d="M2.5 11 6 8.5m12 0 3.5 2.5v8a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2v-8Zm.5 1 8 5.8q1 1 2 0l8-5.8M6 13.5V5.3a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8.2" /><rect x="9.5" y="8.9" width="5" height="4" rx=".7" /><path d="M10.5 8.8V7.5a1.5 1.5 0 0 1 3 0v1.3" /></>,
    lock: <><rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3" /></>,
    eye: <><path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6-10-6-10-6Z" /><circle cx="12" cy="12" r="2.5" /></>,
    send: <path d="m3 11 18-8-6 18-4-8-8-2Zm8 2L21 3" />,
    person: <><circle cx="9" cy="7" r="4" /><path d="M2 21v-2a6 6 0 0 1 6-6h2a6 6 0 0 1 6 6v2m1-11h6m-3-3v6" /></>,
    arrow: <path d="M20 12H4m6-6-6 6 6 6" />,
    play: <path d="m8 4 12 8-12 8V4Z" fill="currentColor" />,
  };
  return <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{strokes[kind]}</svg>;
}

export function EntryFrame({ children, title, variant, subtitle, glyph, testId }: {
  children: ReactNode; title: string; variant: "login" | "register" | "recovery"; subtitle?: string;
  glyph?: "mail" | "lock"; testId?: string;
}) {
  return (
    <main className={styles.page} data-testid={testId}>
      <div className={styles.stage} aria-hidden="true" />
      <div className={styles.shell}>
        <div className={styles.masthead}>
          <Image className={styles.logo} src="/danceup-entry/danceup-logo-v1.png"
            alt="DanceUp" width={404} height={248} preload unoptimized />
        </div>
        <section className={styles.card} data-variant={variant} aria-labelledby="entry-title">
          {glyph && <div className={styles.emblem} data-glyph={glyph}><EntryGlyph kind={glyph === "mail" ? "mailLock" : glyph} /></div>}
          <h1 id="entry-title">{title}</h1>
          {subtitle && <p className={styles.muted}>{subtitle}</p>}
          {children}
        </section>
      </div>
    </main>
  );
}

export function EntryField({ label, type, ...props }: ComponentPropsWithoutRef<"input"> & {
  label: string; type: "email" | "password";
}) {
  const [shown, setShown] = useState(false);
  return <div className={styles.field} {...textFieldFocus}>
    <EntryGlyph kind={type === "email" ? "mail" : "lock"} />
    <label className={styles.control}>
      <span className={styles.srOnly}>{label}</span>
      <input {...props} placeholder={label} type={shown ? "text" : type} />
    </label>
    {type === "password" && <button type="button" className={styles.visibility}
      aria-label={`${shown ? "Ẩn" : "Hiện"} ${label.toLocaleLowerCase("vi")}`}
      onClick={() => setShown(value => !value)}><EntryGlyph kind="eye" /></button>}
  </div>;
}
