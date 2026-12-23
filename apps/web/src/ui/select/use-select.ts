'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { stepFor, type Step } from './select-keys';
import { placeList, type Placement } from './select-place';

interface Shown {
  readonly active: number;
  readonly place: Placement;
}

type Ref<T> = RefObject<T | null>;

interface SelectInput {
  readonly trigger: Ref<HTMLButtonElement>;
  readonly list: Ref<HTMLUListElement>;
  readonly labels: readonly string[];
  /** The chosen option, or -1 when the value is none of them. */
  readonly selected: number;
  readonly align: 'start' | 'end';
  readonly onChoose: (index: number) => void;
}

/**
 * The list's state and its keys. Focus stays on the button the whole time
 * (the highlight is told to screen readers by aria-activedescendant), so
 * closing never has to give focus back.
 */
export function useSelect({ trigger, list, labels, selected, align, onChoose }: SelectInput) {
  const typing = useRef({ text: '', at: 0 });
  const [shown, setShown] = useState<Shown | null>(null);
  const close = useCallback(() => {
    setShown(null);
  }, []);
  const open = (active: number) => {
    const button = trigger.current;
    if (button === null || labels.length === 0) return;
    const screen = { width: window.innerWidth, height: window.innerHeight };
    const place = placeList(button.getBoundingClientRect(), screen, labels.length, align);
    setShown({ active, place });
  };
  const highlight = (active: number) => {
    setShown((now) => (now === null ? now : { ...now, active }));
  };
  const choose = (index: number) => {
    close();
    onChoose(index);
  };
  const take = (step: Step) => {
    if (step.kind === 'open') open(step.index);
    else if (step.kind === 'move') highlight(step.index);
    else if (step.kind === 'choose') choose(step.index);
    else close();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const press = {
      key: event.key,
      modified: event.altKey || event.ctrlKey || event.metaKey,
      at: event.timeStamp,
    };
    const now = { active: shown?.active ?? null, selected, labels };
    const result = stepFor(press, now, typing.current);
    typing.current = result.typing;
    if (result.step.kind === 'none') return;
    // Tab still moves on. Escape closes only this list, not a sheet around it.
    if (event.key !== 'Tab') event.preventDefault();
    if (event.key === 'Escape') event.stopPropagation();
    take(result.step);
  };
  const toggle = () => {
    if (shown === null) open(Math.max(selected, 0));
    else close();
  };
  useDismiss(shown !== null, trigger, list, close);
  useActiveInView(list, shown?.active ?? -1);
  return { shown, toggle, choose, highlight, onKeyDown };
}

/** Closes the list on a press or a focus outside it, and when the page scrolls or resizes. */
function useDismiss(
  open: boolean,
  trigger: Ref<HTMLElement>,
  list: Ref<HTMLElement>,
  close: () => void,
): void {
  useEffect(() => {
    if (!open) return;
    const inList = (target: EventTarget | null) =>
      target instanceof Node && list.current?.contains(target) === true;
    const inside = (target: EventTarget | null) =>
      inList(target) || (target instanceof Node && trigger.current?.contains(target) === true);
    const onOutside = (event: Event) => {
      if (!inside(event.target)) close();
    };
    const onScroll = (event: Event) => {
      if (!inList(event.target)) close();
    };
    document.addEventListener('pointerdown', onOutside, true);
    document.addEventListener('focusin', onOutside);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', onOutside, true);
      document.removeEventListener('focusin', onOutside);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', close);
    };
  }, [open, trigger, list, close]);
}

/** Room kept above and below the highlighted option when the list scrolls to it. */
const BREATH = 6;

/** Scrolls the list, and only the list, until the highlighted option shows. */
function useActiveInView(list: Ref<HTMLElement>, active: number): void {
  useEffect(() => {
    const box = list.current;
    const option = box?.children[active];
    if (box === null || !(option instanceof HTMLElement)) return;
    const top = option.offsetTop;
    const bottom = top + option.offsetHeight;
    if (top < box.scrollTop) box.scrollTo({ top: top - BREATH });
    else if (bottom > box.scrollTop + box.clientHeight)
      box.scrollTo({ top: bottom - box.clientHeight + BREATH });
  }, [list, active]);
}
