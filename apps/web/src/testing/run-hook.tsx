import type { ReactNode } from 'react';
import { createRoot } from './react-client';
import { allowAct, settle, settledUntil } from './settle';

/** What React asks of the page around a root that draws nothing. */
function blankPage(): Element {
  const listens = { addEventListener: () => undefined, removeEventListener: () => undefined };
  const view = { HTMLIFrameElement: function Frame() {}, document: undefined as unknown };
  const page = { ...listens, nodeType: 9, defaultView: view, activeElement: null, body: null };
  view.document = page;
  const root = { ...listens, nodeType: 1, nodeName: 'DIV', tagName: 'DIV', ownerDocument: page };
  return root as unknown as Element;
}

export interface RunningHook<Props, Result> {
  /** What the hook returned on its last render. */
  readonly now: () => Result;
  /** Everything it has returned, in order. */
  readonly all: readonly Result[];
  /** Renders it again with other props. */
  readonly render: (props: Props) => Promise<void>;
  /** Runs something that changes its state, and waits until answers have come and React has settled. */
  readonly act: (work: () => unknown) => Promise<void>;
  /** Waits until `ready` says so (settledUntil). */
  readonly until: (ready: (now: Result) => boolean) => Promise<void>;
  /** Takes the component away: its cleanups run. */
  readonly leave: () => Promise<void>;
}

/**
 * For tests: a hook run by React's own client, with its effects, cleanups
 * and state. The component draws nothing, so no browser is needed.
 */
export async function runHook<Props, Result>(
  hook: (props: Props) => Result,
  first: Props,
  around: (screen: ReactNode) => ReactNode = (screen) => screen,
): Promise<RunningHook<Props, Result>> {
  allowAct();
  const all: Result[] = [];
  function Screen({ props }: { readonly props: Props }) {
    all.push(hook(props));
    return null;
  }
  const root = createRoot(blankPage());
  const render = (props: Props) =>
    settle(() => {
      root.render(around(<Screen props={props} />));
    });
  await render(first);
  const now = () => {
    const last = all.at(-1);
    if (last === undefined) throw new Error('The hook has not rendered.');
    return last;
  };
  return {
    now,
    all,
    render,
    act: settle,
    until: (ready) =>
      settledUntil(
        () => ready(now()),
        () => 'What the test waited for never came.',
      ),
    leave: () =>
      settle(() => {
        root.unmount();
      }),
  };
}
