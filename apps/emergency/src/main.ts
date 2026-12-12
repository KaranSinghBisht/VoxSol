import './style.css';
import { openChain, type Chain } from './chain/client';
import { followUntilSettled } from './follow';
import { findConfirmed, type AllowanceRow } from './flow/find';
import { chainToSend, signChoice } from './flow/fresh';
import { prepareHome, prepareStop, type PrepareContext } from './flow/prepare';
import { confirmSettled } from './flow/settle';
import {
  applyAlongsideFind,
  findsWhileFollowing,
  lookAgain,
  type AlongsideResult,
} from './page/again';
import { finalPhase } from './page/final';
import { pageIsFramed } from './page/frame';
import { blankModel, type PageModel, type Ready } from './page/model';
import { PUBLIC_NODE, chooseRpc } from './rpc/choose';
import { asksPublicNode, namedNodes } from './trust/genesis';
import { render } from './view/render';
import { connectWallet, listedWallets, watchWallets, type SessionAccount } from './wallet/session';
import { submitTransaction } from './wallet/submit';

let model: PageModel = blankModel();
let generation = 0;

function clock(): number {
  return Date.now();
}

function draw(): void {
  const app = document.querySelector('#app');
  if (!(app instanceof HTMLElement)) return;
  const input = app.querySelector('#rpc');
  const rpcInput = input instanceof HTMLInputElement ? input.value : model.rpcInput;
  model = { ...model, rpcInput };
  render(app, model);
}

interface OpenNodes {
  readonly chain: Chain;
  readonly second: Chain | null;
  readonly node: string;
  readonly origin: string;
}

function chosenNodes(): OpenNodes | { code: string } {
  const choice = chooseRpc(model.rpcInput);
  if (!choice.ok) return { code: choice.code };
  const second = asksPublicNode(choice.url) ? openChain(PUBLIC_NODE) : null;
  const extra = second === null ? null : PUBLIC_NODE;
  return {
    chain: openChain(choice.url),
    second,
    node: namedNodes(choice.url, extra),
    origin: namedNodes(choice.url, null),
  };
}

function opened(): OpenNodes | null {
  const nodes = chosenNodes();
  if ('code' in nodes) {
    model = { ...model, phase: { kind: 'refused', code: nodes.code } };
    draw();
    return null;
  }
  return nodes;
}

function rowOf(config: string | undefined): AllowanceRow | null {
  if (config === undefined || model.found === null) return null;
  return model.found.rows.find((row) => row.config === config) ?? null;
}

function contextFor(source: { chain: Chain; second: Chain | null; node: string }): PrepareContext {
  return { chain: source.chain, second: source.second, node: source.node, now: clock() };
}

async function onConnect(index: string | undefined): Promise<void> {
  const wallet = index === undefined ? undefined : model.wallets[Number(index)];
  if (wallet === undefined) return;
  const connected = await connectWallet(wallet);
  if (!connected.ok) {
    model = { ...model, phase: { kind: 'refused', code: connected.code } };
    draw();
    return;
  }
  const session = connected.value.length === 1 ? (connected.value[0] ?? null) : null;
  model = { ...model, accounts: connected.value, session, found: null, phase: { kind: 'idle' } };
  draw();
}

function onAccount(index: string | undefined): void {
  const account = index === undefined ? undefined : model.accounts[Number(index)];
  if (account === undefined) return;
  model = { ...model, session: account, found: null, phase: { kind: 'idle' } };
  draw();
}

async function onFind(): Promise<void> {
  const session = model.session;
  if (session === null) return;
  const nodes = opened();
  if (nodes === null) return;
  model = { ...model, phase: { kind: 'checking' }, node: nodes.node };
  draw();
  const found = await findConfirmed(session.address, nodes.chain, nodes.second, nodes.origin);
  model = found.ok
    ? { ...model, found: found.value, node: nodes.node, phase: { kind: 'idle' } }
    : { ...model, phase: { kind: 'refused', code: found.code } };
  draw();
}

function prepareOne(
  kind: 'stop' | 'home',
  row: AllowanceRow,
  session: SessionAccount,
  context: PrepareContext,
) {
  return kind === 'stop'
    ? prepareStop(row, session.address, context)
    : prepareHome(row, session.address, context);
}

async function onPrepare(kind: 'stop' | 'home', config: string | undefined): Promise<void> {
  const session = model.session;
  const row = rowOf(config);
  if (session === null || row === null) return;
  const nodes = opened();
  if (nodes === null) return;
  model = { ...model, phase: { kind: 'checking' }, node: nodes.node };
  draw();
  const ready = await prepareOne(kind, row, session, contextFor(nodes));
  model = ready.ok
    ? { ...model, node: nodes.node, phase: { kind: 'preview', ready: ready.value } }
    : { ...model, phase: { kind: 'refused', code: ready.code } };
  draw();
}

function wait(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 2000);
  });
}

async function showFinal(ready: Ready, signature: string, session: SessionAccount, mine: number) {
  const confirmed = await confirmSettled(
    session.address,
    chainToSend(ready),
    ready.second,
    signature,
  );
  if (mine !== generation) return;
  const phase = finalPhase(confirmed, ready, signature);
  model = confirmed.ok
    ? { ...model, found: confirmed.value, node: ready.node, phase }
    : { ...model, phase };
  draw();
}

async function followSent(ready: Ready, signature: string, session: SessionAccount, mine: number) {
  const chain = chainToSend(ready);
  model = { ...model, phase: { kind: 'following', ready, signature } };
  draw();
  const verdict = await followUntilSettled(
    () => chain.signature(signature),
    wait,
    () => mine !== generation,
    ready.compiled.lastValidBlockHeight,
  );
  if (mine !== generation) return;
  if (verdict === 'final') {
    await showFinal(ready, signature, session, mine);
    return;
  }
  model =
    verdict === 'pending'
      ? { ...model, phase: { kind: 'following', ready, signature } }
      : { ...model, phase: { kind: 'settled', operation: ready.operation, signature, verdict } };
  draw();
}

async function refreshPreview(ready: Ready): Promise<void> {
  const session = model.session;
  const row = rowOf(ready.config);
  if (session === null || row === null) return;
  const context: PrepareContext = {
    chain: ready.chain,
    second: ready.second,
    node: ready.node,
    now: clock(),
  };
  model = { ...model, phase: { kind: 'checking' } };
  draw();
  const next = await prepareOne(ready.operation, row, session, context);
  model = next.ok
    ? { ...model, phase: { kind: 'preview', ready: next.value } }
    : { ...model, phase: { kind: 'refused', code: next.code } };
  draw();
}

async function signNow(ready: Ready, session: SessionAccount): Promise<void> {
  const chain = chainToSend(ready);
  const mine = ++generation;
  model = { ...model, phase: { kind: 'signing', ready } };
  draw();
  const sent = await submitTransaction({
    session,
    compiled: ready.compiled,
    send: (wire) => chain.send(wire),
  });
  if (mine !== generation) return;
  if (!sent.ok) {
    model = { ...model, phase: { kind: 'refused', code: sent.code } };
    draw();
    return;
  }
  await followSent(ready, sent.value, session, mine);
}

async function onSign(): Promise<void> {
  if (model.phase.kind !== 'preview' || model.session === null) return;
  const ready = model.phase.ready;
  if (signChoice(ready.preparedAt, clock()) === 'refresh') {
    await refreshPreview(ready);
    return;
  }
  await signNow(ready, model.session);
}

async function readAlongside(nodes: OpenNodes): Promise<AlongsideResult> {
  const session = model.session;
  if (session === null) return { code: 'unavailable' };
  const found = await findConfirmed(session.address, nodes.chain, nodes.second, nodes.origin);
  if (!found.ok) return { code: found.code };
  return { found: found.value, node: nodes.node };
}

function stillFollowing(signature: string): boolean {
  return model.phase.kind === 'following' && model.phase.signature === signature;
}

async function findAlongside(): Promise<void> {
  if (model.phase.kind !== 'following') return;
  const signature = model.phase.signature;
  const nodes = chosenNodes();
  const result = 'code' in nodes ? { code: nodes.code } : await readAlongside(nodes);
  if (!stillFollowing(signature)) return;
  model = { ...model, ...applyAlongsideFind(model, result, signature) };
  draw();
}

async function onAgain(): Promise<void> {
  if (lookAgain(model.phase) === 'keep') {
    if (findsWhileFollowing(model.phase)) await findAlongside();
    return;
  }
  generation += 1;
  model = { ...model, phase: { kind: 'idle' } };
  draw();
  await onFind();
}

function onLanguage(): void {
  model = { ...model, lang: model.lang === 'en' ? 'hi' : 'en' };
  draw();
}

async function run(action: string, data: DOMStringMap): Promise<void> {
  if (action === 'language') {
    onLanguage();
    return;
  }
  if (action === 'again') {
    await onAgain();
    return;
  }
  if (
    model.phase.kind === 'checking' ||
    model.phase.kind === 'signing' ||
    model.phase.kind === 'following'
  ) {
    return;
  }
  if (action === 'connect') await onConnect(data['wallet']);
  if (action === 'account') onAccount(data['index']);
  if (action === 'find') await onFind();
  if (action === 'stop' || action === 'home') await onPrepare(action, data['config']);
  if (action === 'sign') await onSign();
}

function boot(): void {
  const app = document.querySelector('#app');
  if (!(app instanceof HTMLElement)) return;
  if (pageIsFramed(() => window.top, window.self)) {
    model = { ...model, phase: { kind: 'framed' } };
    draw();
    return;
  }
  app.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const action = target.closest('button')?.dataset['action'];
    if (action === undefined) return;
    const source = target.closest('button');
    if (!(source instanceof HTMLButtonElement)) return;
    void run(action, source.dataset);
  });
  app.addEventListener('input', (event) => {
    if (event.target instanceof HTMLInputElement && event.target.id === 'rpc') {
      model = { ...model, rpcInput: event.target.value };
    }
  });
  watchWallets(() => {
    model = { ...model, wallets: listedWallets() };
    draw();
  });
  model = { ...model, wallets: listedWallets() };
  draw();
}

boot();
