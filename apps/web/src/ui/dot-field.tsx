'use client';

import { useEffect, useRef } from 'react';
import { createPainter } from './dot-field-paint';
import { useSpeaking } from './speaking';
import { watchPointer } from './dot-field-pointer';

/** A slow drift when nothing stirs it; smooth while a voice or a pointer does. */
const CALM_FRAME_MS = 90;
const LIVELY_FRAME_MS = 33;

interface DotFieldProps {
  readonly className?: string;
  /** How much of the height the tallest part of the wave may fill, from 0 to 1. */
  readonly reach?: number;
}

/**
 * The voice as a field of dots rising from the bottom edge, in the wave's
 * three colours (globals.css; the visitor's country may set them). It drifts
 * slowly, rises under the pointer, and ripples while anything on the page
 * speaks. Decoration only: it is still for people who ask for less motion.
 */
export function DotField({ className = '', reach = 0.85 }: DotFieldProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const speaking = useSpeaking();
  const voice = useRef(false);
  useEffect(() => {
    voice.current = speaking;
  }, [speaking]);
  useEffect(() => {
    const element = canvas.current;
    if (element === null) return undefined;
    return animate(element, reach, () => voice.current);
  }, [reach]);
  return <canvas ref={canvas} aria-hidden="true" className={`block h-full w-full ${className}`} />;
}

function animate(element: HTMLCanvasElement, reach: number, speaking: () => boolean): () => void {
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const pointer = still ? null : watchPointer(element);
  const paint = createPainter(element);
  let visible = true;
  let timer: number | undefined;
  let energy = 0;
  const draw = () => {
    energy += ((speaking() ? 1 : 0) - energy) * 0.12;
    const stir = { energy, ...(pointer?.read() ?? { pointer: 0.5, lift: 0 }) };
    paint(reach, still ? 0 : performance.now() / 1000, stir);
    return stir.energy > 0.02 || stir.lift > 0.02;
  };
  const tick = () => {
    const lively = visible && !document.hidden ? draw() : false;
    if (!still) timer = window.setTimeout(tick, lively ? LIVELY_FRAME_MS : CALM_FRAME_MS);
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
  };
}
