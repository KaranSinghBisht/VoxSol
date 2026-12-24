'use client';

import { getAccessToken } from '@privy-io/react-auth';
import { useCallback, useEffect, useRef, useState } from 'react';
import { askModel } from './ask-api';
import { readAsk, type AskReading } from './read-ask';
import { needsModel, suggestedBy, suggestedByEar, type Suggested } from './suggest';

const API = { getToken: getAccessToken };

export type AskState =
  | { readonly phase: 'idle' }
  /** The model is reading the words. */
  | { readonly phase: 'thinking' }
  | { readonly phase: 'confirm'; readonly suggestion: Extract<Suggested, { kind: 'confirm' }> }
  | { readonly phase: 'answered'; readonly reading: AskReading };

const IDLE: AskState = { phase: 'idle' };

/**
 * The words and what came of them. The rules answer at once, in this
 * browser. Only when they understand nothing are the words sent to the
 * model. A payment or swap it suggests waits for a yes, and so does a name
 * that only sounds like a contact's; the yes puts the plain command in the
 * box and reads it by the rules, as if typed.
 */
export function useAsk(names: readonly string[], namesReady: boolean) {
  const [text, setTextState] = useState('');
  const [state, setState] = useState<AskState>(IDLE);
  // Each answer is a new one, so the allowance's offer starts afresh.
  const [asks, setAsks] = useState(0);
  const call = useRef<AbortController | null>(null);
  useEffect(() => () => call.current?.abort(), []);

  const reset = useCallback(() => {
    call.current?.abort();
    call.current = null;
    setState(IDLE);
  }, []);
  const answer = (reading: AskReading) => {
    setState({ phase: 'answered', reading });
    setAsks((n) => n + 1);
  };
  const show = (next: Suggested) => {
    if (next.kind === 'confirm') setState({ phase: 'confirm', suggestion: next });
    else answer(next.reading);
  };
  const toModel = async (said: string, rules: AskReading) => {
    const controller = new AbortController();
    call.current = controller;
    setState({ phase: 'thinking' });
    const intent = await askModel(said, controller.signal, API);
    if (controller.signal.aborted) return;
    show(suggestedBy(intent, said, names, rules));
  };
  const read = (said: string) => {
    call.current?.abort();
    const rules = readAsk(said, { contacts: [...names] }, namesReady);
    if (needsModel(rules, namesReady) && said.trim() !== '') void toModel(said, rules);
    else show(suggestedByEar(said, names, rules, namesReady));
  };
  const ask = () => {
    read(text);
  };
  /** Words that did not come from the box (heard by voice), read at once. */
  const start = (said: string) => {
    setTextState(said);
    read(said);
  };
  const accept = (command: string) => {
    setTextState(command);
    answer(readAsk(command, { contacts: [...names] }, namesReady));
  };
  const setText = (next: string) => {
    setTextState(next);
    reset();
  };
  return { text, state, asks, setText, ask, start, accept, reject: reset };
}

export type Asking = ReturnType<typeof useAsk>;
