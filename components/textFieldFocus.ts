import type { FocusEvent, KeyboardEvent, MouseEvent } from "react";

// Editable inputs can match :focus-visible even after a tap. Scope the
// exception to one field, including activation through its label. Touch
// generates compatibility mouse events; keyboard clicks have detail 0.
function markPointerEdit(event: MouseEvent<HTMLElement>) {
  if (event.button !== 0 || event.detail === 0 || window.matchMedia("(forced-colors: active)").matches) return;
  const field = event.currentTarget;
  const input = field.querySelector("input");
  if (!input || input.disabled) return;
  field.dataset.pointerEdit = "";
  // A press on padding or a neighbouring control may not focus the input.
  requestAnimationFrame(() => {
    if (document.activeElement !== input) delete field.dataset.pointerEdit;
  });
}

export const textFieldFocus = {
  onMouseDownCapture: markPointerEdit,
  onClickCapture: markPointerEdit,
  onBlurCapture(event: FocusEvent<HTMLElement>) {
    if (event.target instanceof HTMLInputElement) delete event.currentTarget.dataset.pointerEdit;
  },
  onKeyDownCapture(event: KeyboardEvent<HTMLElement>) {
    if (event.key === "Tab") delete event.currentTarget.dataset.pointerEdit;
  },
};
