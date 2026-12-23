import { Anek_Devanagari, Inter, Michroma } from 'next/font/google';

// Self-hosted at build time, so the CSP's font-src 'self' is enough.
// - Inter: everything you read.
// - Michroma: wide, squared letters for headings and the balance only. It
//   has no Devanagari, so Hindi headings fall through to Anek Devanagari.
// - Anek Devanagari: all Hindi.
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
});

/** Put on <html>; globals.css stacks them. */
export const fontVariables = `${inter.variable} ${wide.variable} ${devanagari.variable}`;
