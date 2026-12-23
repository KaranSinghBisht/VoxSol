'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

/** How long a phone-sized walk-through shows a step before moving on. Matches `.fill`. */
const ADVANCE_MS = 4200;
const WIDE = '(min-width: 64rem)';
const STILL = '(prefers-reduced-motion: reduce)';

function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (listener) => {
      const media = window.matchMedia(query);
      media.addEventListener('change', listener);
      return () => {
        media.removeEventListener('change', listener);
      };
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

function useOnScreen(element: React.RefObject<HTMLElement | null>): boolean {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (element.current === null) return undefined;
    const observer = new IntersectionObserver(([entry]) => {
      setSeen(entry?.isIntersecting ?? false);
    });
    observer.observe(element.current);
    return () => {
      observer.disconnect();
    };
  }, [element]);
  return seen;
}

/** On a wide screen the step crossing the middle of the window is the one shown. */
function useScrolledStep(
  on: boolean,
  items: React.RefObject<(HTMLElement | null)[]>,
  show: (index: number) => void,
): void {
  useEffect(() => {
    if (!on) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const index = items.current.indexOf(entry.target as HTMLElement);
          if (entry.isIntersecting && index >= 0) show(index);
        }
      },
      { rootMargin: '-50% 0px -50% 0px' },
    );
    for (const item of items.current) if (item !== null) observer.observe(item);
    return () => {
      observer.disconnect();
    };
  }, [on, items, show]);
}

/**
 * Which step of the walk-through shows on the phone. On a wide screen,
 * scrolling chooses. On a narrow one it moves on by itself every few
 * seconds while in view, until the person taps a step; it never moves by
 * itself for someone who asks for less motion.
 */
export function useActiveStep(count: number) {
  const [active, setActive] = useState(0);
  const [tapped, setTapped] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const items = useRef<(HTMLElement | null)[]>([]);
  const wide = useMedia(WIDE);
  const still = useMedia(STILL);
  const seen = useOnScreen(stage);
  const auto = !wide && !still && !tapped && seen;
  useScrolledStep(wide, items, setActive);

  useEffect(() => {
    if (!auto) return undefined;
    const timer = window.setTimeout(() => {
      setActive((step) => (step + 1) % count);
    }, ADVANCE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [auto, active, count]);

  const choose = useCallback(
    (index: number) => {
      setTapped(true);
      const behavior = still ? 'auto' : 'smooth';
      if (wide) items.current[index]?.scrollIntoView({ block: 'center', behavior });
      else {
        setActive(index);
        stage.current?.scrollIntoView({ block: 'nearest', behavior });
      }
    },
    [wide, still],
  );

  return { active, auto, choose, stage, items };
}
