'use client';

import { useReducer, useState } from 'react';
import { ExitBlocks } from '@/features/allowance/exit/exit-block';
import { ExitSheet } from '@/features/allowance/exit/exit-sheet';
import { EMPTY_AMOUNTS } from '@/features/allowance/setup/amounts';
import { SetupFrame } from '@/features/allowance/setup/frame';
import { initialSetup, reduceSetup, type SetupEvent } from '@/features/allowance/setup/model';
import { CARD } from '@/ui/styles';
import {
  SAMPLE_BLOCK,
  SAMPLE_EXIT,
  SAMPLE_FIELDS,
  SAMPLE_PEOPLE,
  samplePermit,
  sampleReview,
} from './sample-allowance';

const NOTHING = () => undefined;

/** The allowance's setup from the card to the last approval, sending nothing. */
export function PreviewSetup({ onReady }: { readonly onReady: () => void }) {
  const [state, dispatch] = useReducer(reduceSetup, initialSetup('preview', 'preview'));
  const [amounts, setAmounts] = useState(EMPTY_AMOUNTS);
  const review = sampleReview(state.selected);
  // The app writes the limits down before the first approval may be pressed. Here nothing is written.
  const step = (event: SetupEvent): void => {
    if (event.type === 'begin') dispatch({ type: 'preset', written: true, forgetKey: false });
    dispatch(event);
  };
  return (
    <SetupFrame
      screen={state.phase === 'halfway' ? 'exits' : state.phase}
      state={state}
      dispatch={step}
      contacts={SAMPLE_PEOPLE}
      amounts={amounts}
      setAmounts={setAmounts}
      fields={SAMPLE_FIELDS}
      noPrice={false}
      review={review}
      summary={samplePermit(state.approvalIndex)}
      note={null}
      exits={{ stop: 'ready', home: 'ready' }}
      exitNote={false}
      left={null}
      busy={null}
      onApprove={() => {
        const last = state.approvalIndex + 1 >= review.approvals;
        if (last) onReady();
        else dispatch({ type: 'landed', last });
      }}
      onStop={onReady}
      onMoveHome={onReady}
      onConfirm={NOTHING}
      onRetry={NOTHING}
      onLookAgain={NOTHING}
      onScanAgain={NOTHING}
    />
  );
}

/** An allowance in use, and the sheet that stops it. */
export function PreviewExit({ onStopped }: { readonly onStopped: () => void }) {
  const [open, setOpen] = useState(false);
  const [choices, setChoices] = useState(SAMPLE_EXIT.choices);
  return (
    <section className={`${CARD} gap-4`}>
      {open && (
        <ExitSheet
          sheet={{ ...SAMPLE_EXIT, choices }}
          onConfirm={onStopped}
          onCancel={() => {
            setOpen(false);
          }}
          onChoose={setChoices}
        />
      )}
      <ExitBlocks
        blocks={[SAMPLE_BLOCK]}
        enabled={!open}
        headingRef={null}
        onBegin={() => {
          setOpen(true);
        }}
        onRetry={NOTHING}
      />
    </section>
  );
}
