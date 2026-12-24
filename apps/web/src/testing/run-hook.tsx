import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';

/** The real ones, taken before a test fakes the clock. */
const nextTurn = setImmediate;
const wait = setTimeout;

/** How long `until` waits before the test fails: 2,000 looks, 5 ms apart. */
const LOOKS = 2_000;
const BETWEEN_MS = 5;

/** Lets answers already on their way arrive: a fake server's body takes a few turns to read. */
async function arrivals(): Promise<void> {
  for (let turn = 0; turn < 4; turn += 1) {
    await new Promise((resolve) => nextTurn(resolve));
  }
}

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
  /**
   * Waits until `ready` says so, for work that ends in its own time: a hash
   * or a signature is made on another thread, so no number of turns is enough.
   */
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
  // React reads window.event to rank an update, and this flag to allow act().
  const page = globalThis as { window?: unknown; IS_REACT_ACT_ENVIRONMENT?: boolean };
  page.window ??= {};
  page.IS_REACT_ACT_ENVIRONMENT = true;
  const all: Result[] = [];
  function Screen({ props }: { readonly props: Props }) {
    all.push(hook(props));
    return null;
  }
  const root = createRoot(blankPage());
  const settle = (work: () => unknown) =>
    act(async () => {
      await work();
      await arrivals();
    });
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
    until: async (ready) => {
      for (let look = 0; look < LOOKS; look += 1) {
        if (ready(now())) return;
        await settle(() => new Promise((resolve) => wait(resolve, BETWEEN_MS)));
      }
      throw new Error('What the test waited for never came.');
    },
    leave: () =>
      settle(() => {
        root.unmount();
      }),
  };
}
