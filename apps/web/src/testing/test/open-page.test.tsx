import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { expect, it, vi } from 'vitest';
import { openPage } from '../open-page';

function Form({ onSend }: { readonly onSend: (text: string) => void }) {
  const [text, setText] = useState('');
  const [token, setToken] = useState('SOL');
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSend(`${text} ${token}`);
      }}
    >
      <label htmlFor="amount">Amount</label>
      <input
        id="amount"
        value={text}
        onChange={(event) => {
          setText(event.target.value);
        }}
      />
      <label>
        Token
        <select
          value={token}
          onChange={(event) => {
            setToken(event.target.value);
          }}
        >
          <option value="SOL">Solana</option>
          <option value="USDC">Digital dollars</option>
        </select>
      </label>
      <p>
        {text} of {token}
      </p>
      <button type="submit">Send</button>
      <button
        type="button"
        onClick={() => {
          setText('');
        }}
      >
        Clear
      </button>
    </form>
  );
}

it('types, chooses, presses, and sends a form as a browser does', async () => {
  const sent = vi.fn();
  const page = await openPage(<Form onSend={sent} />);
  await page.type('Amount', '12');
  await page.choose('Token', 'Digital dollars');
  expect(page.words()).toContain('12 of USDC');
  await page.press('Send');
  expect(sent.mock.calls).toEqual([['12 USDC']]);
  await page.press('Clear');
  expect(page.words()).toContain('of USDC');
  expect(page.words()).not.toContain('12');
  expect(sent).toHaveBeenCalledTimes(1);
});

function Boxes({ locked }: { readonly locked: boolean }) {
  const [on, setOn] = useState(false);
  return (
    <>
      <label>
        <input
          type="checkbox"
          checked={on}
          onChange={(event) => {
            setOn(event.target.checked);
          }}
        />
        Keep it open
      </label>
      <label>
        <input type="checkbox" role="switch" checked disabled={locked} onChange={() => undefined} />
        Always on
      </label>
      <p>{on ? 'open' : 'closed'}</p>
    </>
  );
}

it('ticks a box, which stays as the screen keeps it', async () => {
  const page = await openPage(<Boxes locked={false} />);
  expect(page.ticked('Keep it open')).toBe(false);
  await page.tick('Keep it open');
  expect(page.ticked('Keep it open')).toBe(true);
  expect(page.words()).toContain('Always on open');
  await page.tick('Keep it open');
  expect(page.words()).toContain('Always on closed');
  await page.tick('Always on');
  expect(page.ticked('Always on')).toBe(true);
  await page.show(<Boxes locked />);
  await page.tick('Always on');
  expect(page.ticked('Always on')).toBe(true);
});

function Switches({ onPress }: { readonly onPress: (name: string) => void }) {
  const press = (name: string) => () => {
    onPress(name);
  };
  return (
    <div onClick={press('around')}>
      <button type="button" disabled onClick={press('off')}>
        Off
      </button>
      <button type="button" aria-disabled aria-pressed onClick={press('quiet')}>
        <span aria-hidden="true">✓</span> Quiet
      </button>
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onPress('alone');
        }}
      >
        Alone
      </button>
      <button type="button" aria-label="Copy the address" onClick={press('copy')}>
        ⧉
      </button>
    </div>
  );
}

it('gives a button that is off no tap, and one that only says so its own', async () => {
  const pressed: string[] = [];
  const page = await openPage(<Switches onPress={(name) => pressed.push(name)} />);
  expect(page.buttons()).toEqual(['Off', 'Quiet', 'Alone', 'Copy the address']);
  expect(page.button('Off')).toEqual({ off: true, chosen: false, leads: null });
  expect(page.button('Quiet')).toEqual({ off: true, chosen: true, leads: null });
  expect(page.button('Alone')).toEqual({ off: false, chosen: false, leads: null });
  await page.press('Off');
  expect(pressed).toEqual([]);
  await page.press('Quiet');
  await page.press('Alone');
  await page.press('Copy the address');
  expect(pressed).toEqual(['quiet', 'around', 'alone', 'copy', 'around']);
});

it('says where a link leads', async () => {
  const page = await openPage(<a href="https://explorer.solana.com/tx/1">Check it</a>);
  expect(page.buttons()).toEqual(['Check it']);
  expect(page.button('Check it').leads).toBe('https://explorer.solana.com/tx/1');
});

it('finds nothing that is not there, and says what is', async () => {
  const page = await openPage(<Form onSend={() => undefined} />);
  expect(() => page.button('Pay')).toThrow('There are: Send | Clear');
  await expect(async () => page.type('Name', 'x')).rejects.toThrow('0 fields are labelled "Name"');
});

function Late({ ended }: { readonly ended: () => void }) {
  const [shown, setShown] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const t = useTranslations('Allowance.setup');
  useEffect(() => {
    const timer = setTimeout(() => {
      setShown(true);
    }, 20);
    return () => {
      clearTimeout(timer);
      ended();
    };
  }, [ended]);
  useEffect(() => {
    if (shown) heading.current?.focus();
  }, [shown]);
  return shown ? (
    <h2 ref={heading} tabIndex={-1}>
      {t('continue')}
    </h2>
  ) : (
    <p hidden>not yet</p>
  );
}

it('waits for what comes late, follows the focus, reads Hindi, and cleans up', async () => {
  const ended = vi.fn();
  const page = await openPage(<Late ended={ended} />, { locale: 'hi' });
  expect(page.words()).toBe('');
  expect(page.focused()).toBe('');
  await page.reads(/\p{Script=Devanagari}/u);
  expect(page.focused()).toBe(page.words());
  expect(ended).not.toHaveBeenCalled();
  await page.leave();
  expect(ended).toHaveBeenCalledTimes(1);
  expect(page.words()).toBe('');
});
