/** Runs once the page and its pictures and fonts have arrived. Gives back the way to call it off. */
export function whenLoaded(run: () => void): () => void {
  if (document.readyState === 'complete') {
    run();
    return () => undefined;
  }
  window.addEventListener('load', run, { once: true });
  return () => {
    window.removeEventListener('load', run);
  };
}

/**
 * Runs once the page has nothing better to do, so its words and buttons come
 * first, or after `within` milliseconds at the latest. Gives back the way to
 * call it off.
 */
export function whenIdle(run: () => void, within = 1200): () => void {
  if (typeof window.requestIdleCallback !== 'function') {
    const timer = window.setTimeout(run, 300);
    return () => {
      window.clearTimeout(timer);
    };
  }
  const idle = window.requestIdleCallback(run, { timeout: within });
  return () => {
    window.cancelIdleCallback(idle);
  };
}
