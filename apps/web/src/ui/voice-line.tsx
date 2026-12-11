'use client';

import { useSpeaking } from './speaking';

/** Waves of 24 units across a 264-unit line: one more than shows, since it drifts by one. */
const WAVE = `M0 8 q6 -10 12 0 ${'t12 0 '.repeat(23).trim()}`;

/**
 * The line VoxSol's own words hang from (globals.css). It is straight until
 * something on the page speaks, and moves as it does. Decoration: what is
 * said is in the words.
 */
export function VoiceLine() {
  const speaking = useSpeaking();
  return (
    <svg
      aria-hidden="true"
      className="voice-line"
      data-speaking={speaking}
      viewBox="0 0 264 16"
      preserveAspectRatio="none"
    >
      <g>
        <path d={WAVE} vectorEffect="non-scaling-stroke" />
      </g>
    </svg>
  );
}
