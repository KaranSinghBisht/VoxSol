import type { ReactNode } from 'react';

/** A block on a black sheet: a slightly lighter ground, so what belongs together reads together. */
export const BLOCK = 'flex flex-col gap-3 rounded-2xl bg-card p-5';

/** The way on, then the way out: side by side where there is room. */
export function SheetActions({ children }: { readonly children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:[&>*:first-child]:flex-1">{children}</div>
  );
}
