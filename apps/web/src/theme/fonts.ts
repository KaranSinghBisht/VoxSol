import { Anek_Devanagari, Inter, Michroma } from 'next/font/google';
import localFont from 'next/font/local';

// Self-hosted at build time, so the CSP's font-src 'self' is enough. An
// English page downloads about 60 KB of these, a Hindi one about 350.
// - Inter: everything you read.
// - Michroma: wide, squared letters for headings and the balance only. It
//   has no Devanagari, so Hindi headings fall through to Anek Devanagari.
// - Anek Devanagari: all Hindi. Not preloaded, because the browser would
//   then fetch its 250 KB for English pages too.
// - Rupee: Inter's own rupee sign and nothing else (1 KB; files/README.md).
//   Inter keeps that sign in a file of 83 KB with 700 letters nobody here uses.
const inter = Inter({ subsets: ['latin'], variable: '--font-latin', display: 'swap' });

const wide = Michroma({
  subsets: ['latin'],
  weight: '400',
  variable: '--font-wide',
  display: 'swap',
});

const devanagari = Anek_Devanagari({
  subsets: ['devanagari'],
  variable: '--font-devanagari',
  display: 'swap',
  preload: false,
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
export const fontVariables = [inter, wide, devanagari, rupee]
  .map((font) => font.variable)
  .join(' ');
