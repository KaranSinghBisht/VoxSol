import type { Intent, TokenSymbol, UnknownReason } from '@voxsol/intents';
import type { CommandContext } from '../../context';

/** Shorthands that keep each record on a few lines. Every result still parses with `Intent`. */
type Unit = 'token' | 'inr' | 'usd';

export const send = (contact: string, token: TokenSymbol, value: string, unit: Unit): Intent => ({
  type: 'send',
  contact,
  token,
  amount: { value, unit },
});

export const swap = (from: TokenSymbol, to: TokenSymbol, value: string, unit: Unit): Intent => ({
  type: 'swap',
  from,
  to,
  amount: { value, unit },
});

export const quote = (from: TokenSymbol, to: TokenSymbol, value: string, unit: Unit): Intent => ({
  type: 'quote',
  from,
  to,
  amount: { value, unit },
});

export const price = (token: TokenSymbol): Intent => ({ type: 'get_price', token });

export const PORTFOLIO: Intent = { type: 'get_portfolio' };

export const CANCEL: Intent = { type: 'cancel' };

export const unknown = (reason: UnknownReason): Intent => ({ type: 'unknown', reason });

/**
 * Address books. Each record carries one, so a resolver can tell a saved
 * name from a near miss. Names are stored as the user typed them.
 */
export const FAMILY: CommandContext = {
  contacts: ['Mummy', 'Papa', 'Rahul', 'Priya Didi', 'Sharma ji'],
};
export const GHAR: CommandContext = { contacts: ['मम्मी', 'पापा', 'राहुल भैया', 'सीमा', 'छोटू'] };
export const FRIENDS: CommandContext = { contacts: ['Mom', 'Dad', 'Ankit', 'Neha', 'Vikram Sir'] };
/** Names that overlap each other or a number word ("Das" is also "das", ten). */
export const LOOKALIKES: CommandContext = { contacts: ['Rahul', 'Rahul bhai', 'Das', 'Mummy'] };

/** A saved name that is also a token's name: the person, never the token. */
export const TOKEN_NAMES: CommandContext = { contacts: ['Sol', 'Mummy', 'Papa'] };
/** Friends whose names make lists and relatives: "Rahul and Priya", "mere dost ke bhai". */
export const PEOPLE: CommandContext = { contacts: ['Rahul', 'Priya', 'Mom', 'Dad', 'Bhai'] };

/** Valid addresses copied from public examples. Nothing ever sends to them: they must be refused. */
export const ADDRESS_A = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';
export const ADDRESS_B = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';
