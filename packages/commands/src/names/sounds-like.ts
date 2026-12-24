import { wordKey } from '../text/key';
import {
  CONSONANTS,
  JOINED,
  UNWRITTEN,
  UNWRITTEN_LAST,
  UNWRITTEN_LAST_JOINED,
  VOWELS,
} from './spellings';

const HALANT = '्';
const DEVANAGARI = /^[\p{Script=Devanagari}]+$/u;
const LATIN = /^[a-z]+$/;

/** A name without what isn't said: case, spaces, dots, hyphens and accents ("Meta Mask", "Zoë"). */
function letters(name: string): string {
  const plain = wordKey(name).replace(/[\s.'’-]+/gu, '');
  return DEVANAGARI.test(plain) ? plain : plain.normalize('NFD').replace(/\p{Mn}/gu, '');
}

interface Sound {
  /** Every way to write it in English letters; '' when it may go unsaid. */
  readonly spelled: readonly string[];
  /** How many Devanagari characters it took. */
  readonly length: number;
}

/** The sound that starts at `at`: a joined pair, a letter said twice (म्म), or one letter. */
function soundAt(word: string, at: number): Sound | null {
  const joined = JOINED.get(word.slice(at, at + 3));
  if (joined !== undefined) return { spelled: joined, length: 3 };
  const letter = word[at] ?? '';
  const spelled = CONSONANTS.get(letter);
  if (spelled === undefined) {
    const vowel = VOWELS.get(letter);
    return vowel === undefined ? null : { spelled: vowel, length: 1 };
  }
  // The y in Priya is often left out inside a word (Pria), never at its start.
  const said = letter === 'य' && at > 0 ? [...spelled, ''] : spelled;
  return { spelled: said, length: word.slice(at + 1, at + 3) === HALANT + letter ? 3 : 1 };
}

/** What follows the consonant that ends just before `at`, when no vowel is written there. */
function unwritten(word: string, at: number): readonly string[] {
  if (at < word.length) return UNWRITTEN;
  return word[at - 2] === HALANT ? UNWRITTEN_LAST_JOINED : UNWRITTEN_LAST;
}

/** The marks that follow a vowel, written or not: संजय, सिंह. */
const AFTER_VOWEL = new Set(['ं', 'ः']);

/** The sounds of a Devanagari word in order. Null when it holds something with no spelling here. */
function soundsOf(word: string): (readonly string[])[] | null {
  const sounds: (readonly string[])[] = [];
  for (let at = 0; at < word.length;) {
    const sound = soundAt(word, at);
    if (sound === null) return null;
    sounds.push(sound.spelled);
    at += sound.length;
    if (!CONSONANTS.has(word[at - 1] ?? '')) continue;
    const next = word[at] ?? '';
    if (next === HALANT) at += 1;
    else if (!VOWELS.has(next) || AFTER_VOWEL.has(next)) sounds.push(unwritten(word, at));
  }
  return sounds;
}

/** Whether `latin` spells the sounds, one after another, from its first letter to its last. */
function spells(sounds: readonly (readonly string[])[], latin: string): boolean {
  let reached = new Set([0]);
  for (const spelled of sounds) {
    const next = new Set<number>();
    for (const from of reached) {
      for (const part of spelled) if (latin.startsWith(part, from)) next.add(from + part.length);
    }
    reached = next;
  }
  return reached.has(latin.length);
}

/** One spelling for the ways English letters write the same sound: Pooja and Puja, Deepak and Dipak. */
function oneSpelling(latin: string): string {
  return latin
    .replace(/ph/g, 'f')
    .replace(/ck|q/g, 'k')
    .replace(/x/g, 'ks')
    .replace(/w/g, 'v')
    .replace(/z/g, 'j')
    .replace(/([bdgjkt])h/g, '$1')
    .replace(/ee|ea|ie|ey|y/g, 'i')
    .replace(/oo|ou/g, 'u')
    .replace(/(.)\1+/g, '$1');
}

/** The same for Devanagari: long and short vowels, and the three ways to write n before a consonant. */
function oneScript(word: string): string {
  return word
    .replace(/[नमणङञ]्(?=[क-ह])/gu, 'ं')
    .replace(/ई/g, 'इ')
    .replace(/ी/g, 'ि')
    .replace(/ऊ/g, 'उ')
    .replace(/ू/g, 'ु')
    .replace(/ण/g, 'न')
    .replace(/ष/g, 'श')
    .replace(/([क-ह])्\1/gu, '$1');
}

/**
 * Whether two names are the same when said aloud, whatever letters each is
 * written in: मम्मी and Mummy, पूजा and Puja, "Meta Mask" and Metamask.
 * Speech-to-text writes a name its own way, not the way it was saved. This
 * is only ever good enough to ask about, never to pay by.
 */
export function soundsLike(one: string, other: string): boolean {
  const [a, b] = [letters(one), letters(other)];
  if (a === '' || b === '') return false;
  if (a === b) return true;
  if (LATIN.test(a) && LATIN.test(b)) return oneSpelling(a) === oneSpelling(b);
  if (DEVANAGARI.test(a) && DEVANAGARI.test(b)) return oneScript(a) === oneScript(b);
  const [hindi, latin] = DEVANAGARI.test(a) ? [a, b] : [b, a];
  if (!DEVANAGARI.test(hindi) || !LATIN.test(latin)) return false;
  const sounds = soundsOf(hindi);
  return sounds !== null && spells(sounds, latin);
}
