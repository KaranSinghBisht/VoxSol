/** Buttons are at least 44 px tall, with a visible keyboard focus ring. */
const BUTTON =
  'inline-flex min-h-11 items-center justify-center rounded-lg px-5 font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

export const PRIMARY_BUTTON = `${BUTTON} bg-primary text-primary-foreground`;
export const SECONDARY_BUTTON = `${BUTTON} border border-border hover:bg-muted`;

/** A panel on the home page. */
export const CARD =
  'mt-4 flex flex-col gap-3 rounded-lg border border-border bg-card p-4 text-card-foreground';
