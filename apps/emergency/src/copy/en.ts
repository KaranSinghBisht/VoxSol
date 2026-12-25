import type { NamedAmount, NamedPay, RoleFact, StuckFact } from '../facts';
import type { Copy, HomeWords, Operation, Settled, StopWords } from './types';

const REFUSALS: Record<string, string> = {
  program_not_allowed:
    'This transaction calls a program this page does not allow. Nothing was signed.',
  fee_payer: 'This wallet would not be the one paying the fee. Nothing was signed.',
  extra_signer: 'Someone other than this wallet would have to sign. Nothing was signed.',
  signature_present: 'This transaction is already signed. Nothing new was sent.',
  lookup_table: 'This transaction hides accounts in a lookup table. Nothing was signed.',
  fee_too_high: 'The fee is higher than this page allows. Nothing was signed.',
  compute_budget_invalid: 'The compute budget is not one this page can check. Nothing was signed.',
  malformed_transaction: 'This transaction could not be read. Nothing was signed.',
  money_elsewhere:
    'Money or rent would go to an account that is not this wallet. Nothing was signed.',
  transfer_not_home:
    'A token would move to an account that is not this wallet. Nothing was signed.',
  sol_not_home: 'SOL would move to an account that is not this wallet. Nothing was signed.',
  rent_not_home:
    'Token-account rent would go to an account that is not this wallet. Nothing was signed.',
  simulation_failed: 'The node ran this and it failed. Nothing was signed.',
  simulation_unavailable: 'The node could not run this. Nothing was signed.',
  config_missing: 'The allowance account was not in the result. Nothing was signed.',
  nothing_to_do: 'There is nothing to do.',
  chain_unavailable: 'The node did not answer. Nothing new was signed.',
  wallet_rejected: 'The wallet did not sign. Nothing was sent.',
  wallet_unsure:
    "The wallet gave an error or no signature, so this page does not know whether it signed and sent this. It may or may not have gone through. Look at the wallet's activity. If nothing is there after two minutes, it has expired: look again, then try once more. Until then, treat the allowance as on.",
  maybe_sent:
    'Your wallet signed this and this page tried to send it, but the node gave no clear answer. It may or may not have gone through. Look the signature up in a Solana explorer. If it is not there after two minutes, it has expired and will not go through: look again, then try once more. Until then, treat the allowance as on.',
  wallet_unsupported: 'This wallet cannot sign on Solana mainnet.',
  rpc_rejected: 'That node address cannot be used. Use https, with no password in it.',
  message_changed: 'The signed transaction is not the one that was checked. It was not sent.',
  unavailable: 'This cannot be signed. Nothing new was sent.',
  role_remains: 'A role that should be removed would still be there. Nothing was signed.',
  role_removed: 'A role would be removed that this action did not name. Nothing was signed.',
  role_changed: 'A role would change that this action does not change. Nothing was signed.',
  unexpected_tokens: 'Tokens would move that this action does not allow. Nothing was signed.',
  unexpected_lamports: 'SOL would move that this action does not allow. Nothing was signed.',
  invalid_expected: 'The check could not match this plan. Nothing was signed.',
  account_not_observed: 'The node left out an account the check needs. Nothing was signed.',
  wallet_below_rent: 'The allowance wallet would be left below its rent. Nothing was signed.',
  authority_changed: 'An account owner would change. Nothing was signed.',
  wrong_amount: 'An amount is not the one that was planned. Nothing was signed.',
  inner_program:
    'This transaction would run a program inside the allowance that this page does not allow. Nothing was signed.',
  instruction_not_allowed:
    'This transaction contains an instruction this page does not allow. Nothing was signed.',
  wrong_network:
    'This node is not Solana mainnet. Paste a mainnet address. Nothing was assumed about an allowance.',
  unconfirmed: 'This page could not confirm that with PublicNode. Treat the allowance as on.',
  config_changed:
    'The allowance changed while this page was reading it. Look again. Nothing was signed.',
};

const STAYS: Record<string, string> = {
  account: 'The allowance account stays.',
  rent: 'The allowance wallet keeps the SOL it needs for rent.',
  token_rent: 'Some token accounts stay open, so their rent stays.',
  wrapped: 'Wrapped SOL stays wrapped.',
  other: 'Tokens this page does not list stay in the allowance.',
};

function list(items: readonly string[]): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1) ?? ''}`;
}

function rolePowers(role: RoleFact): string {
  const parts: string[] = [];
  if (role.programs.length > 0) parts.push(`It can call ${list(role.programs)}.`);
  if (role.tokens.length > 0) {
    const amounts = role.tokens.map((token) => `${token.amount} ${token.name}`);
    parts.push(`It may spend up to ${list(amounts)} now.`);
  }
  if (role.manage) parts.push('It can change who is allowed.');
  if (parts.length === 0) return `Role ${String(role.id)} has no spend this page can read.`;
  return parts.join(' ');
}

function roleLine(role: RoleFact): string {
  if (role.root) return `Role ${String(role.id)} is this wallet's key. Stop does not remove it.`;
  if (role.all) {
    return `Role ${String(role.id)} can do anything this allowance can do. Stop can remove it.`;
  }
  return `Role ${String(role.id)} is not this wallet's key. ${rolePowers(role)} Stop can remove it.`;
}

function holdingLine(kind: 'sol' | 'token' | 'wrapped', amount: NamedAmount, rent: string): string {
  if (kind === 'sol')
    return `SOL in the allowance wallet: ${amount.amount}. It must keep ${rent} SOL for rent.`;
  if (kind === 'wrapped') return `Wrapped SOL: ${amount.amount}.`;
  return `${amount.name}: ${amount.amount}.`;
}

function stuckLine(stuck: StuckFact): string {
  if (stuck.reason === 'frozen') return `${stuck.amount} ${stuck.name} is frozen and cannot move.`;
  return `${stuck.amount} ${stuck.name} cannot move, because this wallet cannot receive it.`;
}

function stopWords(words: StopWords): string {
  const removed = words.removed.map(String);
  const kept = words.kept.map(String);
  const more = words.moreRemain ? ' More roles remain. Look again and stop once more.' : '';
  return `This removes role ${list(removed)}. Role ${list(kept)} stays. The network fee is ${words.feeSol} SOL, paid by this wallet. No other money moves.${more} Nothing is signed until you confirm.`;
}

function homeMoney(words: HomeWords): string {
  const parts = words.tokens.map((token) => `${token.amount} ${token.name}`);
  if (words.wrappedSol !== null) parts.push(`${words.wrappedSol} SOL from wrapped SOL`);
  if (words.sol !== null) parts.push(`${words.sol} SOL`);
  if (parts.length === 0) return 'No listed money moves.';
  return `This brings ${list(parts)} to this wallet.`;
}

function homeWords(words: HomeWords): string {
  const opens = words.opens.map((open) => `${open.amount} SOL to open the ${open.name} account`);
  const openText = opens.length === 0 ? '' : ` This wallet pays ${list(opens)}.`;
  const stays = words.stays.map((stay) => STAYS[stay] ?? '').filter((line) => line.length > 0);
  const blocked = words.claimerBlocked
    ? ' Token-account rent stays, because it would go to another account.'
    : '';
  return `${homeMoney(words)} The network fee is ${words.feeSol} SOL.${openText} ${stays.join(' ')}${blocked} Nothing is signed until you confirm.`;
}

function following(operation: Operation, signature: string): string {
  const what = operation === 'stop' ? 'stop' : 'move home';
  return `Sent the ${what}. Signature ${signature}. This page has not seen it become final, so the allowance is still treated as on.`;
}

function settled(operation: Operation, verdict: Settled, signature: string, node: string): string {
  const what = operation === 'stop' ? 'stop' : 'move home';
  if (verdict === 'final') {
    return `This ${what} is final on ${node}. Signature ${signature}. Below is what the node says now.`;
  }
  if (verdict === 'failed') {
    return `This ${what} landed and failed. Signature ${signature}. It changed nothing in the allowance, so treat the allowance as on.`;
  }
  return `The node has not seen signature ${signature}, and this blockhash can no longer land a new copy. It may still have landed. Check the wallet, then look again. Until the account shows the change, treat the allowance as on.`;
}

function maybeSent(signature: string): string {
  return `${REFUSALS['maybe_sent'] ?? ''} Signature ${signature}.`;
}

function finalAlone(origin: string, signature: string): string {
  return `Final on ${origin} alone. A second check could not confirm it. Signature ${signature}. Treat the allowance as on.`;
}

export const en: Copy = {
  title: 'VoxSol emergency',
  intro:
    'This page stops an AI allowance and brings its money back to your wallet. It does not call VoxSol. Your wallet signs. Nothing is stored.',
  nodeLabel: 'Node',
  nodeHint:
    'An empty field uses PublicNode. A pasted address must be https. It stays in this tab only.',
  connect: 'Connect wallet',
  find: 'Look for allowances',
  stop: 'Stop',
  home: 'Move home',
  sign: 'Sign and send',
  lookAgain: 'Look again',
  language: 'हिंदी',
  checking: 'Checking. Nothing is signed yet.',
  signing:
    "Your wallet is asking for a signature. Once you approve, it is sent. If this stays here for two minutes after you approve, look at the wallet's activity before you try again.",
  none: (node) => `No allowance with roles or money was found for this wallet on ${node}.`,
  solo: (origin) => `PublicNode could not confirm this; what you see comes from ${origin} alone.`,
  framed: 'This page is inside another page. Open it directly.',
  holdingsUnknown:
    'What this allowance holds could not be read. Nothing was assumed about the money.',
  unexpectedAccount: 'An account here is not one this page will move.',
  pickWallet: 'Choose a wallet.',
  noWallet: 'No wallet was found. Open Phantom, Solflare or Backpack, then reload this page.',
  pickAccount: 'Choose the account that owns the allowance.',
  connected: (name, address) => `Connected to ${name}, ${address}.`,
  nodeUsing: (origin) => `Using ${origin}.`,
  roleLine,
  holdingLine,
  stuckLine,
  unreadable: (count) =>
    count === 1
      ? 'One account at an allowance address could not be read. Nothing was assumed about it.'
      : `${String(count)} accounts at allowance addresses could not be read. Nothing was assumed about them.`,
  stopWords,
  homeWords,
  refusal: (code) =>
    REFUSALS[code] ?? REFUSALS['unavailable'] ?? 'This cannot be signed. Nothing new was sent.',
  following,
  settled,
  maybeSent,
  finalAlone,
  contactLine: (contact: NamedPay) =>
    `It may pay ${contact.to} up to ${contact.amount} ${contact.name} now.`,
};
