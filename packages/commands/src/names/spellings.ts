/**
 * How the sounds of Devanagari are written in English letters. People spell
 * one name many ways (Pooja and Puja, Shreya and Shriya), so each letter has
 * every common spelling. Letters are looked up after `wordKey`, which drops
 * the nukta (ज़ is ज) and writes chandrabindu as anusvara.
 */

/** A letter written once or twice: Rahul, Papa and Pappu. */
const twice = (letters: string): string[] =>
  Array.from(letters).flatMap((letter) => [letter, letter + letter]);

export const CONSONANTS: ReadonlyMap<string, readonly string[]> = new Map([
  ['क', [...twice('kcq'), 'ck', 'ch']],
  ['ख', ['kh', ...twice('k')]],
  ['ग', [...twice('g'), 'gh']],
  ['घ', ['gh', 'g']],
  ['ङ', ['n', 'ng']],
  ['च', ['ch', 'cch', 'c']],
  ['छ', ['chh', 'ch']],
  ['ज', [...twice('jz'), 'g']],
  ['झ', ['jh', 'j']],
  ['ञ', ['n', 'ny']],
  ['ट', [...twice('t'), 'th']],
  ['ठ', ['th', ...twice('t')]],
  ['ड', [...twice('d'), 'r']],
  ['ढ', ['dh', 'd', 'rh', 'r']],
  ['ण', twice('n')],
  ['त', [...twice('t'), 'th']],
  ['थ', ['th', 't']],
  ['द', [...twice('d'), 'dh', 'th']],
  ['ध', ['dh', 'd']],
  ['न', twice('n')],
  ['प', twice('p')],
  ['फ', ['ph', ...twice('f')]],
  ['ब', twice('b')],
  ['भ', ['bh', 'b']],
  ['म', twice('m')],
  ['य', [...twice('y'), 'i']],
  ['र', twice('r')],
  ['ल', twice('l')],
  ['ळ', twice('l')],
  ['व', ['v', 'w']],
  ['श', ['sh', 's']],
  ['ष', ['sh', 's']],
  ['स', [...twice('s'), 'c']],
  ['ह', ['h']],
]);

const A = ['a', 'aa', 'ah', 'au'];
const I = ['i', 'ee', 'ii', 'y', 'ie', 'ea', 'ey', 'e'];
const U = ['u', 'oo', 'uu', 'ou', 'o'];
const E = ['e', 'a', 'ay', 'ai', 'ei', 'ae'];
const AI = ['ai', 'ay', 'a', 'e', 'ei', 'ae'];
const O = ['o', 'oh', 'oa', 'ow', 'au'];
const AU = ['au', 'aw', 'ou', 'ow', 'o'];
const OPEN_O = ['o', 'oh', 'a', 'au', 'aw'];
const RI = ['ri', 'ru', 'ree', 'r'];
const NASAL = ['n', 'm', 'ng', ''];

/** A vowel on its own, a vowel sign, or a mark after one. */
export const VOWELS: ReadonlyMap<string, readonly string[]> = new Map([
  ['अ', ['a', 'u']],
  ['आ', A],
  ['ा', A],
  ['इ', I],
  ['ि', I],
  ['ई', I],
  ['ी', I],
  ['उ', U],
  ['ु', U],
  ['ऊ', U],
  ['ू', U],
  ['ऋ', RI],
  ['ृ', RI],
  ['ए', E],
  ['े', E],
  ['ऐ', AI],
  ['ै', AI],
  ['ओ', O],
  ['ो', O],
  ['औ', AU],
  ['ौ', AU],
  ['ऑ', OPEN_O],
  ['ॉ', OPEN_O],
  ['ऍ', AI],
  ['ॅ', AI],
  ['ं', NASAL],
  ['ः', ['h', '']],
]);

/** The vowel a consonant carries unwritten, said or not: the "u" in Mummy, the "e" in Verma, nothing in Ram. */
export const UNWRITTEN: readonly string[] = ['a', 'u', 'e', 'o', ''];
/** At the end it is silent, though English spelling may add an e (Dave)... */
export const UNWRITTEN_LAST: readonly string[] = ['e', ''];
/** ...except after two consonants together: Krishna, Aditya, Narendra. */
export const UNWRITTEN_LAST_JOINED: readonly string[] = ['a', 'e', ''];

/** Letters that are one sound together, joined by a halant. */
export const JOINED: ReadonlyMap<string, readonly string[]> = new Map([
  ['क्ष', ['ksh', 'x', 'ks', 'xh']],
  ['क्स', ['x', 'ks', 'cks', 'cs']],
  ['ज्ञ', ['gy', 'jn', 'gn', 'dny']],
]);
