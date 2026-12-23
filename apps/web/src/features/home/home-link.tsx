'use client';

import { Link, usePathname } from '@/i18n/navigation';
import { FOCUS } from '@/ui/styles';
import { Wordmark } from '@/ui/wordmark';

/**
 * VoxSol's name in a header. It goes to the landing page; on the landing
 * page itself it goes back to the top, which a plain link to the same page
 * would not do.
 */
export function HomeLink() {
  const onLanding = usePathname() === '/';
  return (
    <Link
      href="/"
      className={`rounded-md ${FOCUS}`}
      onClick={(event) => {
        if (!onLanding) return;
        event.preventDefault();
        const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        window.scrollTo({ top: 0, behavior: still ? 'auto' : 'smooth' });
      }}
    >
      <Wordmark />
    </Link>
  );
}
