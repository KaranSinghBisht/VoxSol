const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/** Buttons are at least 48 px tall, with a visible keyboard focus ring. */
const BUTTON = `inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-5 font-semibold transition-colors ${FOCUS}`;

export const PRIMARY_BUTTON = `${BUTTON} bg-primary text-primary-foreground`;
export const SECONDARY_BUTTON = `${BUTTON} border border-border hover:bg-muted`;
/**
 * A button that stays chosen, marked with aria-pressed. Chosen shows by its
 * colour and a tick, not by its words alone: without it, a tap on a person
 * in the allowance's setup changed nothing anyone could see.
 */
export const CHOICE_BUTTON = `${BUTTON} border border-border hover:bg-muted aria-pressed:border-2 aria-pressed:border-primary aria-pressed:bg-primary/15`;
/** Anything that speaks or listens, and nothing else. */
export const VOICE_BUTTON = `${BUTTON} bg-voice text-voice-foreground`;
/** A plain underlined button, for something small beside other words. */
export const TEXT_BUTTON = `min-h-11 rounded-md font-medium underline underline-offset-4 ${FOCUS}`;

/** A text box or a select. */
export const FIELD = `min-h-12 w-full rounded-xl border border-border bg-background px-4 ${FOCUS}`;

/**
 * One part of a screen: its heading, then what belongs to it. The first one
 * under the header, or under the sections' bar (which comes before it in
 * the document), keeps clear of the top.
 */
export const CARD = 'flex flex-col gap-3 first:pt-6 [nav+&]:pt-6';

/** Peacock ground from edge to edge of the column: your money, or VoxSol's own words. */
export const ON_FIELD = 'on-field -mx-5 flex flex-col px-5';
