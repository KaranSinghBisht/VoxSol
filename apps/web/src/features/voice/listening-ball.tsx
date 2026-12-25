'use client';

import { useEffect, useRef } from 'react';
import { BALL_SIZE, paintBall } from './ball-paint';
import { MAX_RECORDING_SECONDS } from './limits';

const STILL = '(prefers-reduced-motion: reduce)';
/** With no movement, how often the ring of seconds is drawn again. */
const STILL_FRAME_MS = 500;
/** How much of the way to its new swell the ball goes in one frame. */
const EASE = 0.1;

interface ListeningBallProps {
  /** When the recording started; null while nothing is recorded. */
  readonly startedAt: number | null;
  /** The recording is on its way to words: half the swell, and no ring. */
  readonly working: boolean;
}

/**
 * VoxSol's voice as a ball of orange dots, the one on the landing page's
 * phone. At rest it breathes; while the microphone is on it swells and
 * ripples, and a ring of dots around it fills to the longest a recording
 * may be. It moves because VoxSol is listening, not with how loud the
 * person is: the recording is not measured. For people who ask for less
 * motion the ball is still and only the ring fills. Decoration: the button
 * and the line under it say the same in words.
 */
export function ListeningBall({ startedAt, working }: ListeningBallProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const energy = useRef(0);
  const listening = startedAt !== null;
  useEffect(() => {
    const element = canvas.current;
    const pen = element?.getContext('2d') ?? null;
    if (element === null || pen === null) return undefined;
    const density = Math.min(window.devicePixelRatio, 2);
    element.width = BALL_SIZE * density;
    element.height = BALL_SIZE * density;
    pen.setTransform(density, 0, 0, density, 0, 0);
    const target = listening ? 1 : working ? 0.45 : 0;
    return animate((seconds, still) => {
      energy.current = still ? target : energy.current + (target - energy.current) * EASE;
      const colours = getComputedStyle(element);
      paintBall(pen, {
        energy: energy.current,
        spent: startedAt === null ? null : spentOf(startedAt),
        seconds: still ? 0 : seconds,
        colour: colours.getPropertyValue('--voice'),
        quiet: colours.getPropertyValue('--border'),
      });
    });
  }, [listening, startedAt, working]);
  return <canvas ref={canvas} aria-hidden="true" className="absolute inset-0 size-full" />;
}

function spentOf(startedAt: number): number {
  return Math.min(Math.max((Date.now() - startedAt) / 1000 / MAX_RECORDING_SECONDS, 0), 1);
}

/** Draws at every frame, or twice a second for people who ask for less motion. */
function animate(draw: (seconds: number, still: boolean) => void): () => void {
  if (window.matchMedia(STILL).matches) {
    draw(0, true);
    const timer = window.setInterval(() => {
      draw(0, true);
    }, STILL_FRAME_MS);
    return () => {
      window.clearInterval(timer);
    };
  }
  let frame = 0;
  const step = (now: number) => {
    draw(now / 1000, false);
    frame = window.requestAnimationFrame(step);
  };
  frame = window.requestAnimationFrame(step);
  return () => {
    window.cancelAnimationFrame(frame);
  };
}
