import { describe, expect, it } from 'vitest';
import type { AllowanceBalances } from '../balances';
import { scanOnPortfolio } from '../exit/when-ready';
import {
  exitScreen,
  type ExitScreen,
  type ExitScreenInput,
  type OursAccount,
  type ViewAccount,
} from '../exit/exit-view';
import { addressOf } from './helpers';

/**
 * Every screen the brief names, from facts alone. Removing a branch here
 * changes what exitScreen returns.
 */

function funds(lamports = 2_000_000_000n): AllowanceBalances {
  return {
    wallet: addressOf(9),
    walletLamports: lamports,
    rentExemptMinimum: 890_880n,
    wrappedSol: null,
    tokens: [],
    stuck: [],
  };
}

const DEVICE = addressOf(4);

function ours(n: number, over: Partial<OursAccount> = {}): OursAccount {
  return {
    kind: 'ours',
    n,
    config: addressOf(n + 10),
    hasRoles: true,
    balances: funds(),
    roles: [{ id: 1, authority: DEVICE, capabilities: [] }],
    ...over,
  };
}

function input(over: Partial<ExitScreenInput> = {}): ExitScreenInput {
  return {
    scan: 'ready',
    enabled: false,
    remembers: false,
    deviceAddress: DEVICE,
    accounts: [],
    unfinished: [],
    corrupt: false,
    stopPreferred: [],
    proving: [],
    mode: 'quiet',
    statuses: [],
    sheet: null,
    ...over,
  };
}

function shown(screen: ExitScreen) {
  if (screen.kind !== 'shown') throw new Error(screen.kind);
  return screen;
}

describe('exitScreen', () => {
  it('shows nothing when the scan worked and nothing is there', () => {
    expect(exitScreen(input())).toEqual({ kind: 'blank', retryOnFocus: false });
  });

  it('stays quiet during the first scan unless this browser remembers an allowance', () => {
    expect(exitScreen(input({ scan: 'pending' }))).toEqual({ kind: 'blank', retryOnFocus: false });
    expect(exitScreen(input({ scan: 'pending', remembers: true }))).toEqual({ kind: 'looking' });
  });

  it('stays quiet after a failed scan and tries again on focus, unless the switch is on or the browser remembers', () => {
    expect(exitScreen(input({ scan: 'failed' }))).toEqual({ kind: 'blank', retryOnFocus: true });
    expect(exitScreen(input({ scan: 'failed', enabled: true })).kind).toBe('unavailable');
    expect(exitScreen(input({ scan: 'failed', remembers: true })).kind).toBe('unavailable');
  });

  it('offers both, then only stop, when the account has roles and money', () => {
    const block = shown(exitScreen(input({ accounts: [ours(1)], remembers: true }))).blocks[0];
    expect(block).toMatchObject({
      kind: 'active',
      heading: 'aiOn',
      primary: 'both',
      secondary: 'stop',
      balancesUnknown: false,
    });
  });

  it('offers only stop when there is no spendable money, the balance is unknown, or stop was preferred', () => {
    const rent = funds(890_880n);
    const noMoney = shown(exitScreen(input({ accounts: [ours(1, { balances: rent })] }))).blocks[0];
    const unknown = shown(exitScreen(input({ accounts: [ours(1, { balances: null })] }))).blocks[0];
    const preferred = shown(
      exitScreen(
        input({
          accounts: [ours(1)],
          stopPreferred: [ours(1).config],
        }),
      ),
    ).blocks[0];
    expect(noMoney).toMatchObject({ primary: 'stop', secondary: null, balancesUnknown: false });
    expect(unknown).toMatchObject({ primary: 'stop', secondary: null, balancesUnknown: true });
    expect(preferred).toMatchObject({ primary: 'stop', secondary: null });
  });

  it('calls a role this browser does not remember a permission, and still offers stop', () => {
    const account = ours(1, {
      roles: [{ id: 1, authority: addressOf(8), capabilities: [{ kind: 'all' }] }],
    });
    const block = shown(exitScreen(input({ accounts: [account] }))).blocks[0];
    expect(block).toMatchObject({
      kind: 'active',
      heading: 'permission',
      primary: 'both',
      secondary: 'stop',
      capabilities: [{ kind: 'all' }],
    });
  });

  it('offers bring home when the AI is off and money remains, and a checking heading while a stop is still being proved', () => {
    const account = ours(1, { hasRoles: false });
    const home = shown(exitScreen(input({ accounts: [account] }))).blocks[0];
    const checking = shown(exitScreen(input({ accounts: [account], proving: [account.config] })))
      .blocks[0];
    expect(home).toMatchObject({ heading: 'moneyLeft', primary: 'home', secondary: null });
    expect(checking).toMatchObject({ heading: 'checking', primary: 'home' });
  });

  it('does not invent a money heading when the balance read failed and there are no roles', () => {
    const block = shown(
      exitScreen(input({ accounts: [ours(1, { hasRoles: false, balances: null })] })),
    ).blocks[0];
    expect(block).toMatchObject({ kind: 'unread' });
  });

  it('shows an unreadable account with no button, and drops a foreign one', () => {
    const accounts: ViewAccount[] = [
      { kind: 'foreign', n: 4, config: addressOf(4) },
      { kind: 'unreadable', n: 2, config: addressOf(2) },
    ];
    const blocks = shown(exitScreen(input({ accounts }))).blocks;
    expect(blocks).toEqual([{ kind: 'unreadable', n: 2, config: addressOf(2) }]);
  });

  it('keeps the other buttons when something is unfinished, and shows a corrupt row the gate could not name', () => {
    const screen = shown(
      exitScreen(
        input({
          accounts: [ours(1)],
          unfinished: [{ signature: 'sig', operation: 'stop', config: addressOf(11) }],
          corrupt: true,
        }),
      ),
    );
    expect(screen.blocks).toHaveLength(1);
    expect(screen.actionsEnabled).toBe(true);
    expect(screen.resume).toBe(true);
    expect(screen.corrupt).toBe(true);
  });

  it('names your AI when one role is this device and lists only the other', () => {
    const account = ours(1, {
      roles: [
        { id: 1, authority: DEVICE, capabilities: [{ kind: 'all' }] },
        { id: 2, authority: addressOf(8), capabilities: [{ kind: 'program' }] },
      ],
    });
    const block = shown(exitScreen(input({ accounts: [account] }))).blocks[0];
    expect(block).toMatchObject({ heading: 'aiOn', capabilities: [{ kind: 'program' }] });
  });

  it('calls every role a permission when this device has no key', () => {
    const block = shown(exitScreen(input({ accounts: [ours(1)], deviceAddress: null }))).blocks[0];
    expect(block).toMatchObject({ heading: 'permission' });
  });

  it('lists accounts newest first', () => {
    const blocks = shown(exitScreen(input({ accounts: [ours(1), ours(7), ours(3)] }))).blocks;
    expect(blocks.map((block) => block.n)).toEqual([7, 3, 1]);
  });

  it('keeps a failed scan visible when there is already something to show', () => {
    const screen = shown(exitScreen(input({ scan: 'failed', accounts: [ours(1)] })));
    expect(screen.statuses.map((status) => status.key)).toContain('scanFailed');
    expect(screen.blocks).toHaveLength(1);
  });

  it('stays on screen while busy, even before the first scan finishes', () => {
    const screen = exitScreen(
      input({ scan: 'pending', mode: 'busy', statuses: [{ key: 'preparing' }] }),
    );
    expect(screen.kind).toBe('shown');
  });

  it('shows wrapped SOL apart from the wallet lamports, and skips an empty token', () => {
    const balances = funds();
    const withWrapped: AllowanceBalances = {
      ...balances,
      wrappedSol: { account: addressOf(8), lamports: 5n, state: 'initialized' },
      tokens: [
        {
          mint: addressOf(70),
          decimals: 6,
          amount: 0n,
          account: addressOf(71),
          state: 'initialized',
        },
      ],
    };
    const block = shown(exitScreen(input({ accounts: [ours(1, { balances: withWrapped })] })))
      .blocks[0];
    if (block?.kind !== 'active') throw new Error('active');
    expect(block.holdings).toEqual([
      { symbol: 'SOL', wrapped: false, baseUnits: balances.walletLamports },
      { symbol: 'SOL', wrapped: true, baseUnits: 5n },
    ]);
  });

  it('does not offer to send a payment again, and a stop still can', () => {
    const payOnly = shown(
      exitScreen(
        input({
          accounts: [ours(1)],
          unfinished: [{ signature: 'pay-sig', operation: 'pay', config: addressOf(11) }],
        }),
      ),
    );
    expect(payOnly.resume).toBe(false);
    const tradeOnly = shown(
      exitScreen(
        input({
          accounts: [ours(1)],
          unfinished: [{ signature: 'trade-sig', operation: 'trade', config: addressOf(11) }],
        }),
      ),
    );
    expect(tradeOnly.resume).toBe(false);
    const stop = shown(
      exitScreen(
        input({
          accounts: [ours(1)],
          unfinished: [{ signature: 'stop-sig', operation: 'stop', config: addressOf(11) }],
        }),
      ),
    );
    expect(stop.resume).toBe(true);
    expect(payOnly.blocks[0]).toMatchObject({ kind: 'active', left: [], slot: 0n });
  });
});

describe('scanOnPortfolio', () => {
  it('scans once the snapshot is ready, or once a later event arrives, and not on the first pending', () => {
    expect(scanOnPortfolio({ status: 'pending' }, null)).toBe(false);
    expect(
      scanOnPortfolio(
        { status: 'ready', currency: 'INR', pricesUnavailable: false, tokens: [] },
        null,
      ),
    ).toBe(true);
    expect(scanOnPortfolio({ status: 'pending' }, { status: 'pending' })).toBe(true);
  });
});
