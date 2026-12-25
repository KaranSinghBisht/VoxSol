import { en } from '../copy/en';
import { hi } from '../copy/hi';
import type { Copy } from '../copy/types';
import { shortAddress } from '../format';
import { applyLanguage } from '../page/lang';
import { busy, type PageModel, type Phase } from '../page/model';
import { chooseRpc } from '../rpc/choose';
import { walletButtonLabel } from '../wallet/session';
import { button, el, para } from './el';
import { allowanceCard } from './rows';

export function copyOf(lang: PageModel['lang']): Copy {
  return lang === 'hi' ? hi : en;
}

function header(copy: Copy): HTMLElement {
  const head = el('header', 'top');
  const titles = el('div', '');
  titles.append(el('h1', '', copy.title), para('', copy.intro));
  head.append(titles, button('language', copy.language));
  return head;
}

function nodeSection(model: PageModel, copy: Copy): HTMLElement {
  const section = el('section', '');
  const label = el('label', '', copy.nodeLabel);
  label.htmlFor = 'rpc';
  const input = el('input', '');
  input.id = 'rpc';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.value = model.rpcInput;
  const choice = chooseRpc(model.rpcInput);
  const hint = choice.ok ? copy.nodeUsing(choice.origin) : copy.refusal('rpc_rejected');
  section.append(label, input, para('hint', copy.nodeHint), para('hint', hint));
  return section;
}

function walletSection(model: PageModel, copy: Copy): HTMLElement {
  const section = el('section', '');
  if (model.session !== null) {
    const line = para(
      '',
      copy.connected(model.session.walletName, shortAddress(model.session.address)),
    );
    line.title = model.session.address;
    section.append(line);
    if (!busy(model.phase)) {
      const find = button('find', copy.find);
      find.classList.add('primary');
      section.append(find);
    }
    return section;
  }
  if (model.accounts.length > 1) {
    section.append(para('', copy.pickAccount));
    const row = el('div', 'row');
    model.accounts.forEach((account, index) => {
      row.append(button('account', shortAddress(account.address), { index: String(index) }));
    });
    section.append(row);
    return section;
  }
  section.append(para('', model.wallets.length === 0 ? copy.noWallet : copy.pickWallet));
  const row = el('div', 'row');
  model.wallets.forEach((wallet, index) => {
    const label = walletButtonLabel(wallet, model.wallets);
    row.append(button('connect', label, { wallet: String(index) }));
  });
  section.append(row);
  return section;
}

function refusedText(
  phase: { readonly code: string; readonly signature?: string; readonly node?: string },
  copy: Copy,
): string {
  if (phase.code === 'unconfirmed' && phase.node !== undefined && phase.signature !== undefined) {
    return copy.finalAlone(phase.node, phase.signature);
  }
  if (phase.code === 'maybe_sent' && phase.signature !== undefined) {
    return copy.maybeSent(phase.signature);
  }
  return copy.refusal(phase.code);
}

export function statusText(model: PageModel): string | null {
  return resultText(model, copyOf(model.lang));
}

/** Look again stays available after a refusal, including a one-node final. */
export function offersAgain(phase: Phase): boolean {
  return phase.kind === 'following' || phase.kind === 'settled' || phase.kind === 'refused';
}

function resultText(model: PageModel, copy: Copy): string | null {
  const phase = model.phase;
  if (phase.kind === 'checking') return copy.checking;
  if (phase.kind === 'signing') return copy.signing;
  if (phase.kind === 'refused') return refusedText(phase, copy);
  if (phase.kind === 'preview' && phase.ready.operation === 'stop')
    return copy.stopWords(phase.ready.words);
  if (phase.kind === 'preview' && phase.ready.operation === 'home')
    return copy.homeWords(phase.ready.words);
  if (phase.kind === 'following') return copy.following(phase.ready.operation, phase.signature);
  if (phase.kind === 'settled') {
    return copy.settled(phase.operation, phase.verdict, phase.signature, model.node);
  }
  return null;
}

function resultSection(model: PageModel, copy: Copy): HTMLElement {
  const section = el('section', 'status');
  section.setAttribute('role', 'status');
  const text = resultText(model, copy);
  if (text !== null) section.append(para('', text));
  if (model.phase.kind === 'preview') {
    const sign = button('sign', copy.sign);
    sign.classList.add('primary');
    section.append(sign);
  }
  if (offersAgain(model.phase)) section.append(button('again', copy.lookAgain));
  return section;
}

function showNone(model: PageModel): boolean {
  return (
    model.found !== null &&
    model.found.rows.length === 0 &&
    model.phase.kind === 'idle' &&
    model.node.length > 0
  );
}

export function render(app: HTMLElement, model: PageModel): void {
  const copy = copyOf(model.lang);
  applyLanguage(model.lang, document.documentElement);
  if (model.phase.kind === 'framed') {
    app.replaceChildren(para('', copy.framed));
    return;
  }
  const main = el('main', '');
  main.append(header(copy), nodeSection(model, copy), walletSection(model, copy));
  const list = el('section', '');
  const found = model.found;
  if (found !== null && found.unreadable > 0) {
    list.append(para('hint', copy.unreadable(found.unreadable)));
  }
  if (showNone(model)) list.append(para('', copy.none(model.node)));
  const solo = found?.soloOrigin;
  if (typeof solo === 'string' && solo.length > 0) list.append(para('hint', copy.solo(solo)));
  if (found !== null) {
    const actions = !busy(model.phase);
    for (const row of found.rows) list.append(allowanceCard(row, copy, actions));
  }
  main.append(list, resultSection(model, copy));
  app.replaceChildren(main);
}
