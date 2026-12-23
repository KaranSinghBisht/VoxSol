'use client';

import { useId } from 'react';
import { useSpeaking } from './speaking';

/** Waves of 24 units across a 264-unit line: one more than shows, since it drifts by one. */
const WAVE = `M0 8 q6 -10 12 0 ${'t12 0 '.repeat(23).trim()}`;

/**
 * The dotted line VoxSol's own words hang from (globals.css), in the voice's
 * colours: orange, blue, then green. It is straight until something on the page
 * speaks, and moves as it does. Decoration: what is said is in the words.
 */
export function VoiceLine({ className = '' }: { readonly className?: string }) {
  const speaking = useSpeaking();
  const gradient = useId();
  return (
    <svg
      aria-hidden="true"
      className={`voice-line ${className}`}
      data-speaking={speaking}
      viewBox="0 0 264 16"
      preserveAspectRatio="none"
    >
      <defs>
        <linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="240" y2="0">
          <stop offset="0" stopColor="var(--orange)" />
          <stop offset="0.5" stopColor="var(--blue)" />
          <stop offset="1" stopColor="var(--green)" />
        </linearGradient>
      </defs>
      <g>
        <path d={WAVE} stroke={`url(#${gradient})`} vectorEffect="non-scaling-stroke" />
      </g>
    </svg>
  );
}
