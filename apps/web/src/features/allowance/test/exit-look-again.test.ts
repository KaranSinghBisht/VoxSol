// The allowance's card looks at the account again when something else changed
// it, and lets an exit that is waiting for its own look have that one first.

import { describe, expect, it } from 'vitest';
import { rescanLanding } from '../setup/landing-view';
import { keysOf, ready, releaseRole, turn, world } from './exit-harness';

describe('a payment by the AI that ends while the card is open', () => {
  it('is looked at once more when nothing else is going on', async () => {
    const made = world();
    await ready(made);
    const seen = made.calls.discover;
    rescanLanding();
    await made.machine.settled();
    expect(made.calls.discover).toBe(seen + 1);
    made.machine.forget();
  });

  // A stop reads the account once before it is signed, and three times after:
  // whether the permission is gone, before the fee money moves, and before the key goes.
  it.each([
    ['whether the permission is gone', 2],
    ['before the fee money comes home', 3],
    ['before the key is deleted', 4],
  ] as const)('waits while a stop looks %s', async (_, which) => {
    const made = world();
    await ready(made);
    releaseRole(made);
    made.flags.holdDiscover = true;
    const seen = made.calls.discover;
    made.machine.confirm();
    for (let look = 1; look < which; look += 1) {
      await turn();
      made.releaseDiscover();
    }
    await turn();
    expect(made.calls.discover).toBe(seen + which);
    rescanLanding();
    await turn();
    expect(made.calls.discover).toBe(seen + which);
    made.flags.holdDiscover = false;
    made.releaseDiscover();
    await made.machine.settled();
    expect(made.calls.discover).toBe(seen + 5);
    expect(made.calls.sweep).toBe(1);
    expect(made.calls.delete).toBe(1);
    const keys = keysOf(made.machine.screen());
    expect(keys).not.toContain('floatStayed');
    expect(keys).not.toContain('keyNotRemoved');
    made.machine.forget();
  });
});
