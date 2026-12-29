import { Inter, Michroma } from 'next/font/google';
import localFont from 'next/font/local';

// Self-hosted, so the CSP's font-src 'self' is enough. An English page
// downloads about 60 KB of these, a Hindi one about 240.
// - Inter: everything you read.
// - Michroma: wide, squared letters for headings and the balance only. It
//   has no Devanagari, so Hindi headings are Anek's.
// - Anek Devanagari: all Hindi, and the Latin letters inside a Hindi heading.
//   Two files, each with its own range, so an English page asks for neither.
// - Rupee: Inter's own rupee sign and nothing else (1 KB). Inter keeps that
//   sign in a file of 83 KB with 700 letters nobody here uses.
// files/README.md says how the last three were made.
const inter = Inter({ subsets: ['latin'], variable: '--font-latin', display: 'swap' });

const wide = Michroma({
  subsets: ['latin'],
  weight: '400',
  variable: '--font-wide',
  display: 'swap',
});

const devanagari = localFont({
  src: './files/anek-deva.woff2',
  weight: '400 700',
  variable: '--font-devanagari',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: 'unicode-range', value: 'U+0900-097F, U+200C-200D, U+25CC' }],
});

const headingLatin = localFont({
  src: './files/anek-latin.woff2',
  weight: '400 700',
  variable: '--font-devanagari-latin',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: 'unicode-range',
      value: 'U+0020-007E, U+00A0, U+00B7, U+00D7, U+2013, U+2018-2019, U+201C-201D, U+2026',
    },
  ],
});

const rupee = localFont({
  src: './files/rupee.woff2',
  weight: '100 900',
  variable: '--font-rupee',
  display: 'swap',
  // Without its range, or with a fallback, this font would come before Inter
  // for every other letter too.
  adjustFontFallback: false,
  declarations: [{ prop: 'unicode-range', value: 'U+20B9' }],
});

/** Put on <html>; globals.css stacks them. */
export const fontVariables = [inter, wide, devanagari, headingLatin, rupee]
  .map((font) => font.variable)
  .join(' ');
