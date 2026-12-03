/** Buttons in the sign-in screens: at least 44 px tall, with a visible keyboard focus ring. */
const BUTTON =
  'inline-flex min-h-11 items-center justify-center rounded-lg px-5 font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

export const PRIMARY_BUTTON = `${BUTTON} bg-primary text-primary-foreground`;
export const SECONDARY_BUTTON = `${BUTTON} border border-border hover:bg-muted`;
