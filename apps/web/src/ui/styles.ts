/** The ring keyboard focus shows. */
export const FOCUS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/** Buttons are at least 48 px tall, with a visible keyboard focus ring. */
const BUTTON = `inline-flex min-h-12 items-center justify-center gap-2.5 rounded-md px-5 font-medium transition-[background-color,transform] active:scale-[0.98] ${FOCUS}`;

/** The small orange dot a main button carries before its words. Decoration. */
const DOT =
  "before:size-1.5 before:shrink-0 before:rounded-full before:bg-orange before:content-['']";

const PRIMARY_LOOK = `${DOT} bg-primary text-primary-foreground hover:bg-primary/85`;
export const PRIMARY_BUTTON = `${BUTTON} ${PRIMARY_LOOK}`;
/** The main button in a header: 44 px tall, smaller words. */
export const SMALL_PRIMARY_BUTTON = `inline-flex min-h-11 items-center justify-center gap-2 rounded-md px-4 text-sm font-medium transition-[background-color,transform] active:scale-[0.98] ${FOCUS} ${PRIMARY_LOOK}`;
export const SECONDARY_BUTTON = `${BUTTON} border border-border bg-card hover:bg-muted`;
/**
 * A button that stays chosen, marked with aria-pressed. Chosen shows by its
 * colour and a tick, not by its words alone: without it, a tap on a person
 * in the allowance's setup changed nothing anyone could see.
 */
export const CHOICE_BUTTON = `${BUTTON} border border-border bg-card hover:bg-muted aria-pressed:border-2 aria-pressed:border-primary aria-pressed:bg-primary/15`;
/** Anything that speaks or listens, and nothing else. */
export const VOICE_BUTTON = `${BUTTON} bg-voice text-voice-foreground hover:bg-voice/90`;
/** The one tap that lets money move for good: Approve. */
export const GO_BUTTON = `${BUTTON} bg-go font-semibold text-go-foreground hover:bg-go/90`;
/** A plain underlined button, for something small beside other words. */
export const TEXT_BUTTON = `min-h-11 rounded-md font-medium underline decoration-muted-foreground/60 underline-offset-4 hover:decoration-current ${FOCUS}`;

/** A text box or a select. */
export const FIELD = `min-h-12 w-full rounded-md border border-border bg-card px-4 placeholder:text-muted-foreground ${FOCUS}`;

/** A box to tick beside a statement, and a switch that turns something on or off (globals.css). */
export const TICK_BOX = `tick-box ${FOCUS}`;
export const TOGGLE = `toggle ${FOCUS}`;

/** Where an amount of money is typed: tall, in the wide face, as the balance is. */
export const AMOUNT_FIELD = `${FIELD} wide min-h-16 text-2xl`;

/** One part of a screen: its heading, then what belongs to it, inside a dashed outline. */
export const CARD =
  'flex flex-col gap-3 rounded-xl border border-dashed border-border bg-card/60 p-5';

/** A black panel (globals.css): the check, the landing's first screen, the wallet's sign-in. */
export const ON_FIELD = 'on-dark flex flex-col rounded-xl px-5';
