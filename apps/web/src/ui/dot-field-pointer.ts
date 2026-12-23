/** How far above the wave, in CSS pixels, a pointer still stirs it. */
const NEAR = 260;
/** How quickly the hill follows the pointer and settles, per frame. */
const EASE = 0.18;

export interface PointerWatch {
  /** Where the hill is now, eased toward the pointer: call once a frame. */
  readonly read: () => { readonly pointer: number; readonly lift: number };
  readonly stop: () => void;
}

/**
 * Follows the pointer over and just above `element`, for the wave to rise
 * under it. The wave sits behind other things and takes no clicks, so this
 * listens on the window and measures against the element's box.
 */
export function watchPointer(element: HTMLElement): PointerWatch {
  let target = { pointer: 0.5, lift: 0 };
  let current = { pointer: 0.5, lift: 0 };
  const move = (event: PointerEvent) => {
    const box = element.getBoundingClientRect();
    const inside =
      event.clientX >= box.left &&
      event.clientX <= box.right &&
      event.clientY >= box.top - NEAR &&
      event.clientY <= box.bottom;
    target = inside
      ? { pointer: (event.clientX - box.left) / Math.max(box.width, 1), lift: 1 }
      : { ...target, lift: 0 };
  };
  const leave = () => {
    target = { ...target, lift: 0 };
  };
  window.addEventListener('pointermove', move, { passive: true });
  window.addEventListener('pointerdown', move, { passive: true });
  document.addEventListener('pointerleave', leave);
  window.addEventListener('blur', leave);
  return {
    read: () => {
      // A hill that has settled jumps to the pointer; a standing one slides.
      const pointer =
        current.lift < 0.02
          ? target.pointer
          : current.pointer + (target.pointer - current.pointer) * EASE;
      current = { pointer, lift: current.lift + (target.lift - current.lift) * EASE };
      return current;
    },
    stop: () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerdown', move);
      document.removeEventListener('pointerleave', leave);
      window.removeEventListener('blur', leave);
    },
  };
}
