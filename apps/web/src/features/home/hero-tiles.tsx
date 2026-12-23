import type { ReactNode } from 'react';
import { INK, PAPER, SCENE, classes } from './hero-palette';
import { frontFace, sideFace } from './iso';
import motion from './scene.module.css';

interface TileProps {
  readonly at: readonly [number, number, number];
  readonly fill: string;
  /** Drawn behind the tile, in its own plane: the mic's rings. */
  readonly behind?: ReactNode;
  readonly children: ReactNode;
}

/** A square tile with depth: its back in ink, its face in `fill`, a glyph drawn on it. */
function Tile({ at, fill, behind, children }: TileProps) {
  const [x, y, z] = at;
  return (
    <g strokeWidth="1.5" stroke={INK}>
      {behind !== undefined && <g transform={frontFace(SCENE, x, y - 10, z)}>{behind}</g>}
      <g transform={frontFace(SCENE, x, y - 10, z)}>
        <rect width="58" height="58" rx="12" fill={INK} stroke={PAPER} />
      </g>
      <g transform={frontFace(SCENE, x, y, z)}>
        <rect width="58" height="58" rx="12" fill={fill} />
        {children}
      </g>
    </g>
  );
}

/** The voice: an orange mic that rings while the phone listens. */
export function VoiceTile() {
  const rings = [0, 1, 2].map((ring) => (
    <rect
      key={ring}
      width="58"
      height="58"
      rx="12"
      fill="none"
      stroke="var(--orange)"
      strokeWidth="2"
      className={motion.ring}
      style={{ '--i': ring } as React.CSSProperties}
    />
  ));
  return (
    <g className={motion.float}>
      <Tile at={[-140, 30, 290]} fill="var(--orange)" behind={rings}>
        <rect x="22" y="13" width="14" height="22" rx="7" fill={INK} stroke="none" />
        <path
          d="M16 29 a13 13 0 0 0 26 0 M29 42 v6"
          fill="none"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
      </Tile>
    </g>
  );
}

/** The words on their way from the mic to the phone. */
export function SpeechDots() {
  return (
    <g className={motion.speech}>
      <path
        d="M76 96 Q 132 92 206 176"
        className={motion.marchFast}
        fill="none"
        stroke="var(--orange)"
        strokeWidth="4"
        strokeLinecap="round"
        strokeDasharray="0 8"
      />
    </g>
  );
}

/** The amount in the person's own money, which jumps as the check is read. */
export function RupeeTile() {
  return (
    <g className={motion.floatSlow}>
      <g strokeWidth="1.5" stroke={INK}>
        <g transform={sideFace(SCENE, 250, 40, 230)}>
          <rect x="-10" width="58" height="58" rx="12" fill={INK} stroke={PAPER} />
        </g>
        <g transform={sideFace(SCENE, 258, 40, 236)}>
          <g className={classes(motion.pop, motion.popRupee)}>
            <rect width="58" height="58" rx="12" fill={PAPER} />
            <text
              x="29"
              y="40"
              fontSize="28"
              textAnchor="middle"
              fill={INK}
              stroke="none"
              style={{ fontFamily: 'var(--font-latin), sans-serif' }}
            >
              ₹
            </text>
          </g>
        </g>
      </g>
    </g>
  );
}

/** Approved: a green tick that arrives only once Approve is pressed. */
export function ApprovedTile() {
  return (
    <g className={motion.floatLate}>
      <g className={classes(motion.pop, motion.popApproved)}>
        <Tile at={[200, 120, 70]} fill="var(--green)">
          <path
            d="M17 30 l8 8 l16 -18"
            fill="none"
            strokeWidth="4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Tile>
      </g>
    </g>
  );
}
