import { Anek_Devanagari, Anek_Latin } from 'next/font/google';

// One family drawn for both scripts (Ek Type, Mumbai), so Hindi and English
// on the same line match. Self-hosted at build time, so the CSP's
// font-src 'self' is enough.
const latin = Anek_Latin({ subsets: ['latin'], variable: '--font-latin', display: 'swap' });

const devanagari = Anek_Devanagari({
  subsets: ['devanagari'],
  variable: '--font-devanagari',
  display: 'swap',
});

/** Put on <html>; globals.css stacks the two. */
export const fontVariables = `${latin.variable} ${devanagari.variable}`;
