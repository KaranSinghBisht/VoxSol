'use client';

import { useReducer, useState } from 'react';
import { address, isAddress } from '@solana/kit';
import { useAddressBook } from '@/features/contacts/use-address-book';
import { EMPTY_AMOUNTS } from './amounts';
import { SetupFrame } from './frame';
import { rescanLanding } from './landing-view';
import { initialSetup, reduceSetup } from './model';
import { chosenContacts, payableContacts } from './people';
import { setupScreen } from './screen';
import { pausedNow } from './swig-changed';
import { useAmountFacts } from './use-amount';
import { useAllowanceLanding } from './use-landing';
import { useSetupRun } from './use-run';
import { useSwigChanged } from './use-swig-changed';

const BOOK_FALLBACK = address('11111111111111111111111111111111');

function bookWallet(wallet: string) {
  return isAddress(wallet) ? wallet : BOOK_FALLBACK;
}

/** The setup sheet. A different person or wallet mounts a fresh one, so nothing is remembered. */
export function SetupSheet(props: { readonly userId: string; readonly wallet: string }) {
  return (
    <SetupBody
      key={`${props.userId}:${props.wallet}`}
      userId={props.userId}
      wallet={props.wallet}
    />
  );
}

function SetupBody(props: { readonly userId: string; readonly wallet: string }) {
  const landing = useAllowanceLanding(props.userId, props.wallet);
  const [state, dispatch] = useReducer(reduceSetup, initialSetup(props.userId, props.wallet));
  const [amounts, setAmounts] = useState(EMPTY_AMOUNTS);
  const book = useAddressBook(props.userId, bookWallet(props.wallet));
  const contacts = isAddress(props.wallet) ? payableContacts(book.view) : [];
  const chosen = chosenContacts(contacts, state.selected);
  const contactKey = chosen.map((entry) => entry.address).join('\n');
  const facts = useAmountFacts(props.userId, props.wallet, contactKey);
  const paused = pausedNow(state, useSwigChanged(state));
  const screen = setupScreen(landing, state.phase, state.permitFailed, paused);
  const run = useSetupRun({
    userId: props.userId,
    wallet: props.wallet,
    state,
    dispatch,
    screen,
    amounts,
    contacts: chosen,
    base: facts.base,
  });
  if (screen === 'hidden') return null;
  return (
    <SetupFrame
      screen={screen}
      state={state}
      dispatch={dispatch}
      contacts={contacts}
      amounts={amounts}
      setAmounts={setAmounts}
      fields={facts.fields}
      noPrice={facts.noPrice}
      review={run.review}
      summary={run.summary}
      quiet={run.quiet}
      exitArmed={run.exitArmed}
      exitNote={run.exitNote}
      left={run.left}
      sending={run.sending}
      onApprove={run.onApprove}
      onStop={run.onStop}
      onMoveHome={run.onMoveHome}
      onConfirm={run.onConfirm}
      onScanAgain={rescanLanding}
    />
  );
}
