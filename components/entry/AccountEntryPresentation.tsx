"use client";

import { useState, type ComponentPropsWithoutRef, type ReactNode } from "react";
import styles from "./AccountAuthScreen.module.css";

type Glyph = "mail" | "lock" | "eye" | "send" | "person" | "arrow" | "play";

export function EntryGlyph({ kind }: { kind: Glyph }) {
  const strokes: Record<Glyph, ReactNode> = {
    mail: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m4 7 8 6 8-6" /></>,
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
      <div className={styles.stage} aria-hidden="true">
        <div className={styles.truss} /><div className={styles.spotlights} />
        <div className={styles.rails} /><div className={styles.floor} />
      </div>
      <div className={styles.shell}>
        <div className={styles.masthead} aria-label="DanceUp">
          <span className={styles.mark} aria-hidden="true" />
          <strong>Dance<span>Up</span></strong>
          <small aria-hidden="true">DANCE TOGETHER</small>
        </div>
        <section className={styles.card} data-variant={variant} aria-labelledby="entry-title">
          {glyph && <div className={styles.emblem}><EntryGlyph kind={glyph} /></div>}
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
  return <div className={styles.field}>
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
