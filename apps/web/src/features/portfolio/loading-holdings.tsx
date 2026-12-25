/**
 * What the balances will look like, while the first ones load: nothing jumps
 * when they arrive, and no made-up number is ever on screen. The words
 * "Loading your balances" stand beside them, so a screen reader skips these.
 */
const BLOCK = 'block rounded-md bg-muted motion-safe:animate-pulse';

/** Where the total will stand, as tall as it. */
export function LoadingTotal() {
  return (
    <span
      aria-hidden="true"
      className={`${BLOCK} h-[clamp(3.5rem,14vw,4.5rem)] w-4/5 max-w-3xl lg:h-32`}
    />
  );
}

/** Where the tokens' lines will stand. */
export function LoadingRows() {
  return (
    <div aria-hidden="true" className="flex flex-col divide-y divide-border">
      {[0, 1, 2].map((row) => (
        <div key={row} className="flex items-center justify-between gap-4 py-5 lg:py-6">
          <div className="flex items-center gap-4">
            <span className={`${BLOCK} size-11 rounded-full lg:size-12`} />
            <span className={`${BLOCK} h-5 w-24`} />
          </div>
          <span className={`${BLOCK} h-5 w-28`} />
        </div>
      ))}
    </div>
  );
}
