import type { ReactNode } from 'react';
import { CheckedIcon } from './icons';

/**
 * One sentence on something that is done, with a tick before it. A payment
 * that went through ends bigger, in green (features/approval/ending.tsx).
 */
export function Ticked({ children }: { readonly children: ReactNode }) {
  return (
    <span className="flex items-start gap-3 font-medium">
      <CheckedIcon />
      <span>{children}</span>
    </span>
  );
}
