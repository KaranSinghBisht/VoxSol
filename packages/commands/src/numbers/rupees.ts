import { keyed, spellings } from '../text/key';
import { addDec, cmpDec, dec, isWhole, parsePlainDecimal, decToString } from './decimal';
import { amountKeys, readAmountKeys, type AmountReading } from './read-amount';

const RUPEE_WORDS = keyed(spellings([[true, ['rupee', 'rupees', 'रुपया', 'रुपये', 'रुपए']]]));
const PAISE_WORDS = keyed(spellings([[true, ['paisa', 'paise', 'पैसा', 'पैसे']]]));
const AND_WORDS = keyed(spellings([[true, ['and', 'aur', 'और']]]));

const NOT_A_NUMBER: AmountReading = { ok: false, reason: 'not_a_number' };

/** Paise said after rupees: a whole number from 1 to 99. */
function readPaise(keys: readonly string[]): AmountReading {
  const reading = readAmountKeys(keys);
  if (!reading.ok) return reading;
  const paise = parsePlainDecimal(reading.value);
  const valid = paise !== null && isWhole(paise) && cmpDec(paise, dec(100)) < 0;
  return valid ? { ok: true, value: decToString(dec(paise.units, 2)) } : NOT_A_NUMBER;
}

function sum(rupees: AmountReading, paise: AmountReading): AmountReading {
  if (!rupees.ok) return rupees;
  if (!paise.ok) return paise;
  const a = parsePlainDecimal(rupees.value);
  const b = parsePlainDecimal(paise.value);
  return a === null || b === null ? NOT_A_NUMBER : { ok: true, value: decToString(addDec(a, b)) };
}

/**
 * Reads rupees said in words, as `@voxsol/spoken-preview` says them:
 * "one lakh twenty five thousand rupees", "एक रुपया", "fifty paise",
 * "twelve rupees and fifty paise", "बारह रुपये और पचास पैसे", "एक हज़ार और
 * एक रुपये पचास पैसे". Gives the
 * amount in rupees as an exact decimal string ("12.5"), with the same
 * refusals as `readAmount`.
 */
export function readRupeeWords(phrase: string): AmountReading {
  const keys = amountKeys(phrase);
  const rupeeAt = keys.findIndex((key) => RUPEE_WORDS.has(key));
  const paiseAt = keys.findIndex((key) => PAISE_WORDS.has(key));
  if (rupeeAt < 0) return paiseAt === keys.length - 1 ? readPaise(keys.slice(0, -1)) : NOT_A_NUMBER;
  const rupees = readAmountKeys(keys.slice(0, rupeeAt));
  if (rupeeAt === keys.length - 1) return rupees;
  // "baarah rupaye aur pachas paise", or "baarah rupaye pachas paise" with no "aur".
  const paiseFrom = AND_WORDS.has(keys[rupeeAt + 1] ?? '') ? rupeeAt + 2 : rupeeAt + 1;
  if (paiseAt !== keys.length - 1 || paiseAt <= paiseFrom) return NOT_A_NUMBER;
  return sum(rupees, readPaise(keys.slice(paiseFrom, paiseAt)));
}
