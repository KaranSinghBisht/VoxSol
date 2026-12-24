import { useEffect, useState, type RefObject } from 'react';

/**
 * Whether any part of `element` is in the window. `first` is the answer
 * until the browser has looked: true for something that should start at
 * once, false for something that should wait until it is seen.
 */
export function useOnScreen(element: RefObject<HTMLElement | null>, first: boolean): boolean {
  const [seen, setSeen] = useState(first);
  useEffect(() => {
    if (element.current === null) return undefined;
    const observer = new IntersectionObserver(([entry]) => {
      setSeen(entry?.isIntersecting ?? first);
    });
    observer.observe(element.current);
    return () => {
      observer.disconnect();
    };
  }, [element, first]);
  return seen;
}
