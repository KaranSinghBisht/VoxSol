import type { TokenSymbol } from '@voxsol/intents/tokens';

/**
 * What is inside the phone and where, in centimetres from the tray's
 * middle. It is a picture of what keeps a payment safe, not a real phone's
 * insides: a tray with a place cut for each thing. Everything leads to the
 * check: the voice asks for one, and the passkey or the AI's own key signs
 * it. Coins move only after it. The last coin's place is a fee's, and it is
 * empty.
 */
export const TRAY = { width: 6.24, height: 6.7, corner: 0.42, depth: 0.24 } as const;

/** A place cut into the tray. A round one is as wide as it is high. */
export interface Well {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly corner: number;
}

const round = (x: number, y: number, radius: number): Well => ({
  x,
  y,
  width: radius * 2,
  height: radius * 2,
  corner: radius,
});

export const WELLS = {
  passkey: { x: -1.42, y: 1.86, width: 2.86, height: 2.56, corner: 0.34 },
  ai: round(1.66, 1.86, 0.92),
  voice: round(-2.14, -0.72, 0.68),
  check: { x: 0.98, y: -0.72, width: 3.7, height: 1.24, corner: 0.24 },
} as const satisfies Readonly<Record<string, Well>>;

export type ThingName = keyof typeof WELLS;

const COIN_ROW = -2.48;
const COIN_WELL = 0.58;

/** The coins, each in its own round place. */
export const COINS = [
  { symbol: 'SOL', ...round(-2.2, COIN_ROW, COIN_WELL) },
  { symbol: 'USDC', ...round(-0.73, COIN_ROW, COIN_WELL) },
  { symbol: 'USDT', ...round(0.73, COIN_ROW, COIN_WELL) },
] as const satisfies readonly (Well & { readonly symbol: TokenSymbol })[];

/** The place for a fee: cut like a coin's, with nothing in it and nothing leading to it. */
export const FEE: Well = round(2.2, COIN_ROW, COIN_WELL);

/** The ring of dots round the AI's key: full up to its limit, faint past it. */
export const LIMIT = { radius: 1.13, dots: 32, within: 21 } as const;

type Point = readonly [number, number];

/** A dotted way from one thing to the next. `turn` is which of the wave's colours it takes. */
interface Way {
  readonly turn: 0 | 1 | 2;
  readonly points: readonly Point[];
}

/** They stop short of the wells' edges, so the first and last dots stand clear of them. */
export const WAYS: readonly Way[] = [
  {
    turn: 0,
    points: [
      [-1.34, -0.72],
      [-0.98, -0.72],
    ],
  },
  {
    turn: 1,
    points: [
      [-0.5, 0.45],
      [-0.5, 0.03],
    ],
  },
  {
    turn: 1,
    points: [
      [1.66, 0.6],
      [1.66, 0.03],
    ],
  },
  {
    turn: 2,
    points: [
      [-0.73, -1.45],
      [-0.73, -1.8],
    ],
  },
  {
    turn: 2,
    points: [
      [0.73, -1.45],
      [0.73, -1.8],
    ],
  },
  {
    turn: 2,
    points: [
      [-0.9, -1.62],
      [-2.2, -1.62],
      [-2.2, -1.8],
    ],
  },
];

const PITCH = 0.17;

/** One dot of a way: where it is, its colour, and how far along the payment it stands, 0 to 3. */
export interface WayDot {
  readonly x: number;
  readonly y: number;
  readonly turn: 0 | 1 | 2;
  readonly along: number;
}

/** Every way's dots, evenly spaced from its first point to its last. */
export function wayDots(): readonly WayDot[] {
  return WAYS.flatMap(({ turn, points }) => {
    const legs = points.slice(1).map((to, index) => [points[index] ?? to, to] as const);
    const length = legs.reduce((sum, [a, b]) => sum + Math.hypot(b[0] - a[0], b[1] - a[1]), 0);
    const count = Math.max(2, Math.round(length / PITCH) + 1);
    return Array.from({ length: count }, (_, index) => {
      const share = index / (count - 1);
      const [x, y] = pointAlong(legs, share * length);
      return { x, y, turn, along: turn + share };
    });
  });
}

function pointAlong(legs: readonly (readonly [Point, Point])[], distance: number): Point {
  let left = distance;
  for (const [a, b] of legs) {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (left <= length) {
      const share = length === 0 ? 0 : left / length;
      return [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share];
    }
    left -= length;
  }
  return legs.at(-1)?.[1] ?? [0, 0];
}

/** The dots of the ring round the AI's key, from the left over the top. */
export function limitDots(): readonly { x: number; y: number; within: boolean }[] {
  return Array.from({ length: LIMIT.dots }, (_, index) => {
    const angle = Math.PI - (index / LIMIT.dots) * Math.PI * 2;
    return {
      x: WELLS.ai.x + Math.cos(angle) * LIMIT.radius,
      y: WELLS.ai.y + Math.sin(angle) * LIMIT.radius,
      within: index < LIMIT.within,
    };
  });
}
