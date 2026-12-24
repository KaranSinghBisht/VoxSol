import type { ReactNode } from 'react';
import { Chevron } from './chevron';
import { TEXT_BUTTON } from './styles';

/**
 * A line that opens to show more. The browser's own `details`, so it works
 * from the keyboard and a search in the page finds what is inside, with our
 * chevron in place of the browser's triangle.
 */
export function Disclosure({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <details className="group">
      <summary
        className={`${TEXT_BUTTON} flex w-fit cursor-pointer list-none items-center gap-2 py-2.5 [&::-webkit-details-marker]:hidden`}
      >
        {label}
        <Chevron className="group-open:rotate-180" />
      </summary>
      {children}
    </details>
  );
}
