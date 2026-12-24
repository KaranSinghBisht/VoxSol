'use client';

import type { ReactNode } from 'react';
import motion from './scene.module.css';
import { useActiveStep } from './use-active-step';

export interface WalkStep {
  readonly title: string;
  readonly text: string;
  /** What the phone shows at this step. */
  readonly screen: ReactNode;
}

interface WalkthroughProps {
  readonly steps: readonly WalkStep[];
  /** Names the list of steps. */
  readonly label: string;
  /** Under the phone: that this is an example and no money moves. */
  readonly note: string;
}

const STEP = [
  'group flex flex-col gap-2 rounded-xl border border-dashed border-border p-4 transition-colors',
  'data-[active=true]:border-solid data-[active=true]:border-foreground',
  'lg:min-h-[62vh] lg:justify-center lg:rounded-none lg:border-0 lg:border-l lg:pl-8',
].join(' ');

/**
 * A payment in three steps beside a phone that plays each one. On a wide
 * screen the phone stays in view while the steps scroll past it; on a
 * narrow one the phone moves on by itself and a tap picks a step. The phone
 * is a picture of the steps' own words, so it is hidden from screen readers.
 */
export function Walkthrough({ steps, label, note }: WalkthroughProps) {
  const { active, auto, choose, stage, items } = useActiveStep(steps.length);
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,27rem)] lg:gap-16">
      <div
        ref={stage}
        className="lg:sticky lg:top-[max(5.5rem,calc(50vh-21rem))] lg:order-2 lg:self-start"
      >
        <Stage screens={steps.map((step) => step.screen)} active={active} note={note} />
      </div>
      <ol aria-label={label} className="flex flex-col gap-3 lg:order-1 lg:gap-0">
        {steps.map((step, index) => (
          <StepItem
            key={step.title}
            step={step}
            index={index}
            active={index === active}
            auto={auto}
            choose={choose}
            itemRef={(element) => {
              items.current[index] = element;
            }}
          />
        ))}
      </ol>
    </div>
  );
}

interface StepItemProps {
  readonly step: WalkStep;
  readonly index: number;
  readonly active: boolean;
  /** Whether the walk-through is moving on by itself. */
  readonly auto: boolean;
  readonly choose: (index: number) => void;
  readonly itemRef: (element: HTMLLIElement | null) => void;
}

/** One step: its number, its title (a button that shows it on the phone), and what it means. */
function StepItem({ step, index, active, auto, choose, itemRef }: StepItemProps) {
  return (
    <li
      ref={itemRef}
      data-active={active}
      data-auto={auto && active}
      aria-current={active ? 'step' : undefined}
      className={STEP}
    >
      <p
        aria-hidden="true"
        className="wide text-sm text-muted-foreground lg:text-5xl lg:transition-colors lg:group-data-[active=true]:text-foreground"
      >
        {`0${String(index + 1)}`}
      </p>
      <h3 className="wide text-xl leading-snug lg:text-3xl lg:text-muted-foreground lg:transition-colors lg:group-data-[active=true]:text-foreground">
        <button
          type="button"
          aria-pressed={active}
          className="rounded-md text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
          onClick={() => {
            choose(index);
          }}
        >
          {step.title}
        </button>
      </h3>
      <p className="max-w-[42ch] text-muted-foreground lg:text-lg">{step.text}</p>
      <span aria-hidden="true" className="mt-1 block h-0.5 overflow-hidden rounded-full lg:hidden">
        <span className={`block h-full bg-foreground ${motion.fill ?? ''}`} />
      </span>
    </li>
  );
}

interface StageProps {
  readonly screens: readonly ReactNode[];
  readonly active: number;
  readonly note: string;
}

/** The phone on its lit card, one screen up at a time. */
function Stage({ screens, active, note }: StageProps) {
  return (
    <div className="glow-card flex flex-col items-center gap-4 rounded-2xl px-4 pt-8 pb-5">
      <div
        aria-hidden="true"
        className="rounded-[2.7rem] bg-[#0d0e0e] p-2.5 shadow-[0_0_0_1px_rgb(255_255_255/0.14),0_24px_60px_-28px_rgb(0_0_0/0.55)]"
      >
        <div className="relative h-[31.5rem] w-[16.5rem] overflow-hidden rounded-[2.1rem] text-[#0d0e0e]">
          {screens.map((screen, index) => (
            <div
              // The steps never reorder, so a place is a stable key.
              key={index}
              data-active={index === active}
              className="absolute inset-0 translate-y-3 opacity-0 transition-[opacity,transform] duration-500 data-[active=true]:translate-y-0 data-[active=true]:opacity-100 motion-reduce:transition-none"
            >
              {screen}
            </div>
          ))}
          <span className="absolute top-2.5 left-1/2 h-1.5 w-16 -translate-x-1/2 rounded-full bg-[#0d0e0e]" />
        </div>
      </div>
      <p className="max-w-[34ch] text-center text-sm text-muted-foreground">{note}</p>
    </div>
  );
}
