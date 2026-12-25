import type { ReactNode } from 'react';
import { CARD } from './styles';

interface PageSectionProps {
  /** The heading's id, which names the section for a screen reader. */
  readonly titleId: string;
  readonly title: string;
  readonly intro?: string;
  /** What else goes under the heading, off the card, such as what happens to a recording. */
  readonly aside?: ReactNode;
  readonly children: ReactNode;
}

/**
 * One whole section of the wallet, such as Send or Activity: what it is for,
 * large, and beside it on a wide window the card where the work is done.
 */
export function PageSection({ titleId, title, intro, aside, children }: PageSectionProps) {
  return (
    <section
      aria-labelledby={titleId}
      className="grid gap-x-16 gap-y-6 lg:grid-cols-[minmax(0,0.72fr)_minmax(0,1fr)] lg:pt-6"
    >
      <div className="flex min-w-0 flex-col gap-4 self-start lg:sticky lg:top-40">
        <h2
          id={titleId}
          className="wide text-[clamp(2rem,8vw,2.75rem)] leading-[1.06] tracking-[-0.03em] text-balance lg:text-[clamp(2.75rem,4vw,4rem)] [&:lang(hi)]:leading-[1.25] [&:lang(hi)]:tracking-normal"
        >
          {title}
        </h2>
        {intro !== undefined && (
          <p className="max-w-[40ch] text-lg leading-relaxed text-muted-foreground">{intro}</p>
        )}
        {aside}
      </div>
      <div className={CARD}>{children}</div>
    </section>
  );
}
