"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import CharacterCreationStage3D from "../character/CharacterCreationStage3D";
import { getCharacterCatalogEntry } from "../character/character-catalog";
import type { CharacterCreationProfileV1 } from "../character/character-profile";
import { parseM3LobbyAppearance } from "../character/m3-lobby-appearance";
import styles from "./OwnProfileOverlay.module.css";

type Props = {
  // Caller must supply only its same-session, server-verified own persisted profile.
  profile: CharacterCreationProfileV1;
  // False until the existing decorative portrait renderer is cancelled/disposed.
  // Caller must also unmount immediately on account/session change or logout.
  rendererAvailable: boolean;
  onClose: () => void;
  returnFocusRef?: RefObject<HTMLButtonElement | null>;
};

const TAU = 2 * Math.PI;
const wrap = (yaw: number) => Number.isFinite(yaw) ? ((yaw % TAU + TAU) % TAU) : 0;

export default function OwnProfileOverlay({ profile, rendererAvailable, onClose, returnFocusRef }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const drag = useRef<{ id: number; startX: number; yaw: number } | null>(null);
  const closeOwner = useRef(onClose);
  closeOwner.current = onClose;
  const [opened, setOpened] = useState(false);
  const [yaw, setYaw] = useState(0);
  const entry = getCharacterCatalogEntry(profile.characterAssetId);
  const appearance = useMemo(() => parseM3LobbyAppearance(profile.characterAssetId, profile), [profile]);
  const canRender = Boolean(opened && rendererAvailable && entry?.m3RigFamily && appearance);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const opener = returnFocusRef?.current ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    try {
      dialog.showModal();
      setOpened(true);
      closeRef.current?.focus({ preventScroll: true });
    } catch {
      // Do not mount a renderer or expose a non-modal profile if native dialog is unavailable.
      closeOwner.current();
      return;
    }
    return () => {
      drag.current = null;
      if (dialog.open) dialog.close();
      queueMicrotask(() => {
        if (dialog.isConnected || !opener?.isConnected || opener.matches(":disabled") || opener.closest("[inert], [hidden], [aria-hidden='true']")) return;
        const active = document.activeElement;
        if (!active || active === document.body || !active.isConnected) opener.focus({ preventScroll: true });
      });
    };
  }, [returnFocusRef]);

  const beginDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!canRender || !event.isPrimary || event.button !== 0) return;
    drag.current = { id: event.pointerId, startX: event.clientX, yaw };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const moveDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const active = drag.current;
    if (!canRender || !active || active.id !== event.pointerId) return;
    setYaw(wrap(active.yaw - (event.clientX - active.startX) * 0.012));
  };
  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== event.pointerId) return;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const rotate = (delta: number) => { if (canRender) setYaw(value => wrap(value + delta)); };

  return (
    <dialog ref={dialogRef} className={styles.dialog} aria-labelledby="own-profile-heading" data-testid="own-profile-overlay"
      onCancel={event => { event.preventDefault(); closeOwner.current(); }} >
      <header className={styles.header}>
        <h1 id="own-profile-heading">Hồ sơ nhân vật</h1>
        <button ref={closeRef} type="button" className={styles.close} onClick={() => closeOwner.current()} aria-label="Đóng hồ sơ">×</button>
      </header>
      <h2 className={styles.name}>{profile.name}</h2>
      <div className={styles.body} data-testid="own-profile-rotation" onPointerDown={beginDrag} onPointerMove={moveDrag}
        onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag}>
        {canRender && appearance && entry ? (
          <CharacterCreationStage3D assetId={entry.id} appearance={appearance} focus="body" yaw={yaw} inspectionOnly />
        ) : <div className={styles.placeholder} role="status">{rendererAvailable ? "Không thể xác minh ngoại hình để xem 3D." : "Đang chuẩn bị chế độ xem nhân vật…"}</div>}
      </div>
      <div className={styles.rotate} role="group" aria-label="Xoay nhân vật">
        <button type="button" onClick={() => rotate(Math.PI / 8)} disabled={!canRender} aria-label="Xoay trái">↶</button>
        <button type="button" onClick={() => setYaw(0)} disabled={!canRender} aria-label="Về góc nhìn ban đầu">Chính diện</button>
        <button type="button" onClick={() => rotate(-Math.PI / 8)} disabled={!canRender} aria-label="Xoay phải">↷</button>
      </div>
      <section className={styles.privateInfo} aria-label="Cấp độ và tài sản chưa xác nhận">
        <p>Cấp độ · Chưa xác nhận</p><p>EXP · Chưa xác nhận</p><p>Coin · Chưa xác nhận</p><p>Gem · Chưa khả dụng</p>
        <p>Thống kê đã xác minh · Chưa khả dụng</p>
      </section>
      <footer className={styles.links}>
        <button type="button" disabled>Cửa hàng</button>
        <button type="button" disabled>Túi đồ</button>
        <small>Chưa khả dụng</small>
      </footer>
    </dialog>
  );
}
