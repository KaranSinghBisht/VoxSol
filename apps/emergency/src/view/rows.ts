import { shortAddress } from '../format';
import { offersStop, type AllowanceRow } from '../flow/find';
import type { Copy } from '../copy/types';
import { button, el, para } from './el';

function roleBlock(row: AllowanceRow, copy: Copy, card: HTMLElement): void {
  for (const role of row.roles) {
    card.append(para('', copy.roleLine(role)));
    for (const contact of role.contacts) card.append(para('hint', copy.contactLine(contact)));
  }
}

function moneyBlock(row: AllowanceRow, copy: Copy, card: HTMLElement): void {
  if (row.balances === null) {
    card.append(para('hint', copy.holdingsUnknown));
    return;
  }
  for (const holding of row.holdings) {
    card.append(para('', copy.holdingLine(holding.kind, holding, row.rent ?? '0')));
  }
  for (const stuck of row.stuck) card.append(para('hint', copy.stuckLine(stuck)));
  if (row.unexpected > 0) card.append(para('hint', copy.unexpectedAccount));
}

export function allowanceCard(row: AllowanceRow, copy: Copy, actions: boolean): HTMLElement {
  const card = el('article', 'card');
  const title = el('h2', '', shortAddress(row.config));
  title.title = row.config;
  card.append(title);
  roleBlock(row, copy, card);
  moneyBlock(row, copy, card);
  if (!actions) return card;
  const rowActions = el('div', 'row');
  const extra = { config: row.config };
  if (offersStop(row)) rowActions.append(button('stop', copy.stop, extra));
  if (row.hasMoney || row.stuck.length > 0) rowActions.append(button('home', copy.home, extra));
  if (rowActions.childElementCount > 0) card.append(rowActions);
  return card;
}
