import { describe, expect, it } from 'vitest';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';

/** The sentences the brief fixes, including the ones a literal reading would make untrue. */
const ENGLISH = {
  headingAiOn: 'The AI can spend from this allowance',
  headingNotMade: 'This phone did not set up this account.',
  headingMoneyLeft: 'The AI is off. Your money is still in its wallet.',
  buttonBoth: 'Stop the AI and bring my money home',
  buttonStop: 'Only stop the AI',
  buttonHome: 'Bring my money home',
  preparing: 'Checking what will happen...',
  sheetStop:
    'The AI will not be able to spend again. This takes effect as soon as it lands on Solana.',
  sheetStopNeutral:
    'This permission will not be able to spend again. This takes effect as soon as it lands on Solana.',
  sheetHome: 'This comes back to your main wallet:',
  fee: 'Network fee',
  passkey: 'Confirm with passkey',
  sending: 'Sending...',
  following: 'Waiting for Solana to confirm...',
  recheck: 'Done. Checking once more that nothing else turned it back on...',
  doneStop: 'The AI is off.',
  donePermission: 'The permission is removed.',
  doneHome: 'Your money is back in your main wallet.',
  partial: "{done} of {total} of the AI's permissions removed.",
  partialNeutral: '{done} of {total} of the permissions removed.',
  failedNothing: 'That did not go through, and nothing moved. Try again.',
  failedFee: 'That did not go through. Only the network fee was paid. Try again.',
  unknown: 'We cannot tell yet whether that went through. Your money is safe either way.',
  sweepUnknown: 'We cannot tell yet whether that went through. Your money is safe either way.',
  unknownStop: 'We cannot tell yet whether the AI was stopped, so treat it as still on.',
  couldNotCheck: 'We could not check whether the AI is still on.',
  scanFailed: 'We could not check your AI allowance.',
  unreadable:
    'There is an allowance at this address that this version of VoxSol cannot read. Write to support@voxsol.app.',
  stayAccount: 'About {amount} of rent stays in the allowance account.',
  stayAccountPlain: 'The allowance account stays, and its rent stays with it.',
  stayMinimum: 'The allowance wallet keeps {amount}, the least Solana allows.',
  stayMinimumPlain: 'The allowance wallet keeps the least SOL Solana allows.',
  stayOpen: 'The empty {symbol} account stays open.',
  stayOpenPlain: 'The empty account stays open.',
  stayWrapped: 'Wrapped SOL stays where it is.',
  stayOther: 'Any token other than SOL, USDC and USDT stays where it is.',
  floatStays: "The SOL this phone kept for the AI's fees comes back to your wallet.",
  floatHolds: "{amount} this phone kept for the AI's fees comes back to your wallet.",
  floatStayed: '{amount} of the fee money stayed on this phone.',
  floatStayedPlain: 'The fee money stayed on this phone.',
  bringFloatHome: 'Bring it home',
  keyMayRemain: "The AI's key may still be on this phone.",
  unfinishedSweep: 'Bringing the fee money home was signed and Solana has not confirmed it yet.',
  keyNotRemoved:
    "The AI's permission is gone from Solana, but its key could not be removed from this phone.",
  removeKeyAgain: 'Try removing the key again',
  chain: "We couldn't reach Solana. Nothing was sent.",
  wouldFail: 'Solana says this would not go through right now. Nothing was sent.',
  ourFault:
    'VoxSol stopped this, because it did not look right. Nothing was sent. Write to support@voxsol.app and mention {code}.',
  tookAWhile: 'That took a while, so we checked again.',
  changed: 'The amounts changed. Look again, then confirm.',
  looking: 'Checking your AI allowance...',
} as const;

describe('allowance exit copy', () => {
  it('keeps the English sentences', () => {
    expect(en.Allowance.exit).toMatchObject(ENGLISH);
    expect(JSON.stringify(en.Allowance.exit)).not.toContain('0.01');
    expect(JSON.stringify(en.Allowance.exit)).not.toContain('\u2014');
    expect(JSON.stringify(en.Allowance.exit)).not.toContain('off on this device');
    expect(en.Allowance.exit).not.toHaveProperty('dismissed');
  });

  it('gives Hindi the same keys, without an em dash', () => {
    expect(Object.keys(hi.Allowance.exit).sort()).toEqual(Object.keys(en.Allowance.exit).sort());
    expect(JSON.stringify(hi.Allowance.exit)).not.toContain('\u2014');
    expect(hi.Allowance.exit.headingNotMade).toBe('यह खाता इस फ़ोन पर सेट नहीं किया गया।');
    expect(hi.Allowance.exit.sheetStopNeutral).toBe(
      'यह अनुमति दोबारा खर्च नहीं कर पाएगी। Solana पर पहुँचते ही यह लागू हो जाता है।',
    );
    expect(hi.Allowance.exit.donePermission).toBe('अनुमति हटा दी गई है।');
    expect(hi.Allowance.exit.partialNeutral).toBe('{total} अनुमतियों में से {done} हटा दी गई हैं।');
    expect(hi.Allowance.exit.sweepUnknown).toBe(hi.Allowance.exit.unknown);
  });
});
