/**
 * What is on the phone's circuit board and where, in centimetres from its
 * middle. It is a picture of what keeps a payment safe, not a real phone's
 * board: the passkey, the AI's own key, the voice and the check are chips,
 * and the place for a fee has nothing soldered to it.
 */
export const BOARD = { width: 6.24, height: 6.7 } as const;

export interface ChipPlan {
  readonly name: 'passkey' | 'ai' | 'voice' | 'check' | 'solana';
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
}

export const CHIPS: readonly ChipPlan[] = [
  { name: 'passkey', label: 'PASSKEY', x: -1.55, y: 1.55, width: 2.1, height: 2.1, depth: 0.15 },
  { name: 'ai', label: 'AI KEY', x: 1.5, y: 1.95, width: 1.7, height: 1.5, depth: 0.13 },
  { name: 'voice', label: 'VOICE', x: -2.05, y: -1.25, width: 1.3, height: 1.15, depth: 0.12 },
  { name: 'check', label: 'CHECK', x: -0.35, y: -1.35, width: 1.25, height: 1.55, depth: 0.12 },
  { name: 'solana', label: 'SOLANA', x: -1.4, y: -2.65, width: 2.3, height: 0.62, depth: 0.1 },
];

/** The four gold rings a screw goes through. */
export const CORNERS = [
  [-2.85, 3.1],
  [2.85, 3.1],
  [2.85, -3.1],
  [-2.85, -3.1],
] as const;

/** The empty place for a fee: bare gold pads and a printed outline. */
export const FEE = { x: 1.65, y: -0.85, size: 1.6 } as const;

export interface Part {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
}

/** Numbers that look scattered and are the same every time. */
function scatter(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

const clearOf = (x: number, y: number, boxes: readonly (readonly number[])[]): boolean =>
  boxes.every(([bx = 0, by = 0, w = 0, h = 0]) => Math.abs(x - bx) > w || Math.abs(y - by) > h);

/** The small parts between the chips, in short rows as a real board has them, touching nothing. */
export function smallParts(): readonly Part[] {
  const next = scatter(48271);
  const taken: (readonly [number, number, number, number])[] = [
    ...CHIPS.map(
      (chip) => [chip.x, chip.y, chip.width / 2 + 0.16, chip.height / 2 + 0.14] as const,
    ),
    [FEE.x, FEE.y, FEE.size / 2 + 0.42, FEE.size / 2 + 0.3],
    [FEE.x - 0.5, FEE.y + FEE.size / 2 + 0.32, 0.6, 0.24],
    [1.62, -2.6, 1.5, 0.62],
    ...CORNERS.map(([x, y]) => [x, y, 0.34, 0.34] as const),
  ];
  const parts: Part[] = [];
  for (let attempt = 0; attempt < 900 && parts.length < 92; attempt += 1) {
    const upright = next() > 0.5;
    const [long, short] = next() > 0.82 ? [0.26, 0.16] : [0.15, 0.08];
    const [width, height] = upright ? [short, long] : [long, short];
    const x = Math.round((next() - 0.5) * (BOARD.width - 0.5) * 8) / 8;
    const y = Math.round((next() - 0.5) * (BOARD.height - 0.5) * 8) / 8;
    if (!clearOf(x, y, taken)) continue;
    taken.push([x, y, width / 2 + 0.15, height / 2 + 0.15]);
    parts.push({ x, y, width, height, depth: 0.05 + next() * 0.05 });
  }
  return parts;
}
