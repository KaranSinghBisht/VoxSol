/**
 * What the server said when a payment claimed its request: `claimed` or
 * `already` may be sent, `refused` is any other answer, `lost` is no answer.
 * On its own here, so a screen can name it without loading what signs.
 */
export type ClaimHold = 'claimed' | 'already' | 'refused' | 'lost';
