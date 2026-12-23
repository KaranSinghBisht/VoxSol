import type { ReactNode } from 'react';
import { boxEdges, disc, frontFace, type Scene } from './iso';
import motion from './scene.module.css';

const SCENE: Scene = { ox: 120, oy: 150 };
const INK = 'var(--foreground)';
const PAPER = 'var(--card)';
const GUIDE = 'var(--border)';
const TILE = 76;

export type Spot = 'key' | 'limit' | 'fee';

const LINE = {
  fill: 'none',
  strokeWidth: 3,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;

/** What each tile shows, drawn on a 76-unit square. */
const GLYPHS: Readonly<Record<Spot, ReactNode>> = {
  key: (
    <>
      <circle cx="28" cy="38" r="10" {...LINE} />
      <path d="M38 38 h22 M52 38 v8 M58 38 v6" {...LINE} />
    </>
  ),
  limit: (
    <>
      <path d="M16 50 a22 22 0 0 1 44 0" {...LINE} />
      <path d="M38 50 l11 -14" {...LINE} />
      <circle cx="38" cy="50" r="3.5" fill={INK} stroke="none" />
    </>
  ),
  fee: (
    <text
      x="38"
      y="48"
      textAnchor="middle"
      fontSize="24"
      fill={INK}
      stroke="none"
      style={{ fontFamily: 'var(--font-wide), var(--font-latin), sans-serif' }}
    >
      ₹0
    </text>
  ),
};

/** Each card's tile bobs on its own beat, so the row never moves as one. */
const BEATS: Readonly<Record<Spot, string | undefined>> = {
  key: motion.float,
  limit: motion.floatSlow,
  fee: motion.floatLate,
};

/**
 * A small line drawing for a landing card: one tile floating over a round
 * pedestal, inside the dashed box it was drawn in. The tile rises when its
 * card is pointed at (scene.module.css). Decoration: the card says it all.
 */
export function SpotScene({ spot }: { readonly spot: Spot }) {
  const cage = boxEdges(SCENE, { min: [-50, -50, 0], max: [50, 50, 120] });
  const top = disc(SCENE, 0, 0, 0, 62);
  const foot = disc(SCENE, 0, 0, -14, 62);
  const shadow = disc(SCENE, 0, 0, 0, 30);
  return (
    <svg aria-hidden="true" viewBox="0 0 240 210" className="h-auto w-full max-w-60" fill="none">
      <g stroke={GUIDE} strokeDasharray="3 5" className={motion.march}>
        {cage.map(([from, to]) => (
          <line
            key={`${from.join()}-${to.join()}`}
            x1={from[0]}
            y1={from[1]}
            x2={to[0]}
            y2={to[1]}
          />
        ))}
      </g>
      <g stroke={INK} strokeWidth="1.5">
        <path
          d={`M${String(top.cx - top.rx)} ${String(top.cy)} V${String(foot.cy)} A${String(foot.rx)} ${String(foot.ry)} 0 0 0 ${String(foot.cx + foot.rx)} ${String(foot.cy)} V${String(top.cy)} Z`}
          fill={INK}
        />
        <ellipse cx={top.cx} cy={top.cy} rx={top.rx} ry={top.ry} fill={PAPER} />
        <ellipse {...shadow} fill={INK} stroke="none" opacity="0.1" />
        <g className={motion.lift}>
          <g className={BEATS[spot]}>
            <g transform={frontFace(SCENE, -TILE / 2, -6, TILE + 30)}>
              <rect width={TILE} height={TILE} rx="16" fill={INK} />
            </g>
            <g transform={frontFace(SCENE, -TILE / 2, 6, TILE + 30)}>
              <rect width={TILE} height={TILE} rx="16" fill={PAPER} />
              {GLYPHS[spot]}
            </g>
          </g>
        </g>
      </g>
    </svg>
  );
}
