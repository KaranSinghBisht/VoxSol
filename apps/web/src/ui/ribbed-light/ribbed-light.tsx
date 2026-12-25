'use client';

import { useEffect, useRef, useState } from 'react';
import { useSpeaking } from '../speaking';
import { createLightPainter, type LightPainter, type LightWish } from './light-paint';

/** It drifts so slowly that more pictures a second than this cannot be told apart. */
const FRAME_MS = 40;
/** Where the light stands when the page opens, and for people who ask for less motion. */
const OPENING = 144;
/** How quickly the light follows a pointer, per picture. */
const EASE = 0.06;

/**
 * A light behind ribbed glass, for a black panel's background: put it first
 * inside the panel, which must be `relative`. It drifts slowly, leans after
 * the pointer, and brightens while anything on the page speaks. Decoration
 * only. The panel's own `lit` glow (globals.css) stands in for it until it
 * is drawn, and where a browser cannot draw it.
 */
export function RibbedLight({ low, calm = false }: LightWish) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const speaking = useSpeaking();
  const voice = useRef(false);
  const [given, setGiven] = useState(0);
  useEffect(() => {
    voice.current = speaking;
  }, [speaking]);
  useEffect(() => {
    const element = canvas.current;
    if (element === null) return undefined;
    const painter = createLightPainter(element, { low, calm });
    if (painter === null) return undefined;
    element.dataset['on'] = '';
    const stop = animate(element, painter, () => voice.current);
    const unwatch = watchLoss(element, () => {
      setGiven((times) => times + 1);
    });
    return () => {
      unwatch();
      stop();
    };
  }, [low, calm, given]);
  return (
    <canvas
      ref={canvas}
      aria-hidden="true"
      className="ribbed pointer-events-none absolute inset-0 size-full"
    />
  );
}

/**
 * A phone may take a page's graphics away, and give them back later. Until
 * then the panel's still glow shows again; `restored` draws the light anew.
 */
function watchLoss(element: HTMLCanvasElement, restored: () => void): () => void {
  const lost = (event: Event) => {
    // Without this the browser never gives them back.
    event.preventDefault();
    delete element.dataset['on'];
  };
  element.addEventListener('webglcontextlost', lost);
  element.addEventListener('webglcontextrestored', restored);
  return () => {
    element.removeEventListener('webglcontextlost', lost);
    element.removeEventListener('webglcontextrestored', restored);
  };
}

/** Where the pointer is on the window, from -1 to 1 each way. */
function watchLean(): {
  readonly read: () => readonly [number, number];
  readonly stop: () => void;
} {
  let target = [0, 0] as const satisfies readonly [number, number] as readonly [number, number];
  let now = target;
  const move = (event: PointerEvent) => {
    if (event.pointerType === 'touch') return;
    target = [
      (event.clientX / window.innerWidth) * 2 - 1,
      (event.clientY / window.innerHeight) * 2 - 1,
    ];
  };
  window.addEventListener('pointermove', move, { passive: true });
  return {
    read: () => {
      now = [now[0] + (target[0] - now[0]) * EASE, now[1] + (target[1] - now[1]) * EASE];
      return now;
    },
    stop: () => {
      window.removeEventListener('pointermove', move);
    },
  };
}

function animate(
  element: HTMLCanvasElement,
  painter: LightPainter,
  speaking: () => boolean,
): () => void {
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const pointer = still ? null : watchLean();
  const started = performance.now();
  let [visible, energy] = [true, 0];
  let timer: number | undefined;
  const draw = () => {
    energy += ((speaking() ? 1 : 0) - energy) * 0.08;
    painter.paint({
      seconds: OPENING + (still ? 0 : (performance.now() - started) / 1000),
      lean: pointer?.read() ?? [0, 0],
      voice: still ? 0 : energy,
    });
  };
  const tick = () => {
    if (visible && !document.hidden) draw();
    if (!still) timer = window.setTimeout(tick, FRAME_MS);
  };
  const resize = new ResizeObserver(draw);
  resize.observe(element);
  const seen = new IntersectionObserver(([entry]) => {
    visible = entry?.isIntersecting ?? true;
  });
  seen.observe(element);
  tick();
  return () => {
    window.clearTimeout(timer);
    resize.disconnect();
    seen.disconnect();
    pointer?.stop();
    painter.dispose();
  };
}
