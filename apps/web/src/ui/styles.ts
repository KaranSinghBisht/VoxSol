/** The ring keyboard focus shows. */
export const FOCUS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/** What every button does under a finger, and the ring keyboard focus shows on it. */
const PRESS = `rounded-md font-medium transition-[background-color,transform] active:scale-[0.98] ${FOCUS}`;
/**
 * Buttons are at least 48 px tall. Words too long for one line, on a small
 * phone or in large type, break evenly and keep clear of the edges.
 */
const ROW = `inline-flex min-h-12 items-center justify-center gap-2.5 py-2.5 text-balance ${PRESS}`;
const BUTTON = `${ROW} px-5 text-center`;

/**
 * The small orange dot a main button carries before its first word, and
 * keeps there when the words take two lines. It is an empty inline box, 6 px
 * of padding across, because a line can break after an inline-block.
 */
const DOT =
  "before:me-2.5 before:rounded-full before:bg-orange before:p-[3px] before:align-middle before:text-[0px] before:leading-[0] before:content-['']";

const PRIMARY_LOOK = `inline-block content-center py-3 text-center text-balance ${PRESS} ${DOT} bg-primary text-primary-foreground hover:bg-primary/85`;
export const PRIMARY_BUTTON = `${PRIMARY_LOOK} min-h-12 px-5`;
/** The main button in a header: 44 px tall, smaller words. */
export const SMALL_PRIMARY_BUTTON = `${PRIMARY_LOOK} min-h-11 px-4 text-sm`;
export const SECONDARY_BUTTON = `${BUTTON} border border-border bg-card hover:bg-muted`;
/**
 * A button that stays chosen, marked with aria-pressed. Chosen shows by its
 * colour and a tick, not by its words alone: without it, a tap on a person
 * in the allowance's setup changed nothing anyone could see.
 */
export const CHOICE_BUTTON = `${BUTTON} border border-border bg-card hover:bg-muted aria-pressed:border-2 aria-pressed:border-primary aria-pressed:bg-primary/15`;
/** Anything that speaks or listens, and nothing else: its icon, then its words. */
export const VOICE_BUTTON = `${ROW} px-5 text-start bg-voice text-voice-foreground hover:bg-voice/90`;
/** The one tap that lets money move for good: Approve. As wide as its sheet, so the sides can be narrow. */
export const GO_BUTTON = `${ROW} px-3 text-center bg-go font-semibold text-go-foreground hover:bg-go/90`;
/** A plain underlined button, for something small beside other words. */
export const TEXT_BUTTON = `min-h-11 rounded-md font-medium underline decoration-muted-foreground/60 underline-offset-4 hover:decoration-current ${FOCUS}`;

/** A text box or a select. */
export const FIELD = `min-h-12 w-full rounded-md border border-border bg-card px-4 placeholder:text-muted-foreground ${FOCUS}`;

/** A box to tick beside a statement, and a switch that turns something on or off (globals.css). */
export const TICK_BOX = `tick-box ${FOCUS}`;
export const TOGGLE = `toggle ${FOCUS}`;

/** Where an amount of money is typed: tall, in the wide face, as the balance is. */
export const AMOUNT_FIELD = `${FIELD} wide min-h-16 text-2xl`;

/** The width every page keeps its words to: the landing page's own. */
export const PAGE_WIDTH = 'mx-auto w-full max-w-[84rem] px-5 lg:px-10';
/** From inside that column, a band as wide as the window, its words still in the column. */
export const BLEED = 'mx-[calc(50%-50vw)] px-[calc(50vw-50%)]';

/** One part of a screen on a sheet of its own: its heading, then what belongs to it. */
export const CARD = 'flex min-w-0 flex-col gap-4 rounded-2xl bg-card p-5 lg:p-7';

/** A black panel (globals.css): the check, the landing's first screen, the wallet's sign-in. */
export const ON_FIELD = 'on-dark flex flex-col rounded-xl px-5';
/** The same inside a card. On a phone it takes back most of the card's margin, for its own words. */
export const CARD_FIELD = `${ON_FIELD} max-sm:-mx-3`;
