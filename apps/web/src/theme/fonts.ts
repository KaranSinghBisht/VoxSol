import { Inter, Noto_Sans_Devanagari } from 'next/font/google';

// Self-hosted at build time, so the CSP's font-src 'self' is enough.
const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });

const devanagari = Noto_Sans_Devanagari({
  subsets: ['devanagari'],
  variable: '--font-devanagari',
  display: 'swap',
});

/** Put on <html>; globals.css stacks Inter for Latin and Noto Sans Devanagari for Hindi. */
export const fontVariables = `${inter.variable} ${devanagari.variable}`;
