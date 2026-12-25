import { DotField } from '@/ui/dot-field';

/**
 * The dot wave along the foot of a black panel. On a wide screen
 * it is as tall as the panel's bottom padding, so no dot crosses the words.
 */
export function HeroWave() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 bottom-0 h-44 lg:h-48"
    >
      <DotField reach={0.85} />
    </div>
  );
}
