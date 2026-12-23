import type { CSSProperties } from 'react';

/**
 * The colours the dot wave, the logo and the glow wear, by the visitor's
 * country: three stops, left to right. They are tuned to read on a black
 * panel, which is the only place the wave and the logo's mark are drawn, so
 * a flag's black is left out and its navy is lifted. Decoration only:
 * buttons, the voice's orange, Approve's green and the check before a
 * payment never change with these.
 */
export type Trio = readonly [string, string, string];

/** VoxSol's own: orange, blue, green. India's, and anywhere not listed below. */
export const HOUSE_COLOURS: Trio = ['#ff7a1a', '#2e8bff', '#14f195'];

const R = '#ff4d5e';
const W = '#f4f5f4';
const B = '#4d7dff';
const G = '#22c47a';
const Y = '#ffd633';
const O = '#ff8a33';
const SKY = '#6cc5ff';
const MAROON = '#c4476a';

const FLAGS: Readonly<Record<string, Trio>> = {
  // South Asia
  IN: HOUSE_COLOURS,
  PK: [G, W, G],
  BD: [G, R, G],
  LK: [Y, O, G],
  NP: [R, W, B],
  // East and South-East Asia
  JP: [R, W, R],
  CN: [R, Y, R],
  HK: [R, W, R],
  TW: [B, W, R],
  KR: [R, W, B],
  VN: [R, Y, R],
  TH: [R, W, B],
  ID: [R, '#ff9aa5', W],
  SG: [R, '#ff9aa5', W],
  MY: [R, Y, B],
  PH: [B, Y, R],
  KH: [B, R, B],
  MM: [Y, G, R],
  LA: [R, B, R],
  // Oceania
  AU: [B, W, R],
  NZ: [B, W, R],
  // North America
  US: [R, W, B],
  CA: [R, W, R],
  MX: [G, W, R],
  // Central America and the Caribbean
  GT: [SKY, W, SKY],
  CR: [B, W, R],
  PA: [B, W, R],
  DO: [B, W, R],
  JM: [G, Y, G],
  TT: [R, W, R],
  // South America
  BR: [G, Y, B],
  AR: [SKY, W, Y],
  CO: [Y, B, R],
  CL: [B, W, R],
  PE: [R, W, R],
  VE: [Y, B, R],
  EC: [Y, B, R],
  BO: [R, Y, G],
  UY: [B, W, Y],
  PY: [R, W, B],
  // Western Europe
  GB: [B, W, R],
  IE: [G, W, O],
  FR: [B, W, R],
  DE: [R, O, Y],
  ES: [R, Y, R],
  PT: [G, Y, R],
  IT: [G, W, R],
  NL: [R, W, B],
  BE: [Y, O, R],
  LU: [R, W, SKY],
  CH: [R, W, R],
  AT: [R, W, R],
  // Northern Europe
  SE: [B, Y, B],
  NO: [R, W, B],
  DK: [R, W, R],
  FI: [B, W, B],
  IS: [B, W, R],
  EE: [B, W, B],
  LV: [MAROON, W, MAROON],
  LT: [Y, G, R],
  // Central and Eastern Europe
  PL: [W, '#ff9aa5', R],
  CZ: [B, W, R],
  SK: [W, B, R],
  HU: [R, W, G],
  RO: [B, Y, R],
  BG: [W, G, R],
  GR: [B, W, B],
  RS: [R, B, W],
  HR: [R, W, B],
  SI: [W, B, R],
  UA: [B, Y, B],
  RU: [W, B, R],
  // West and Central Asia
  TR: [R, W, R],
  IL: [B, W, B],
  SA: [G, W, G],
  AE: [G, W, R],
  QA: [MAROON, W, MAROON],
  KW: [G, W, R],
  BH: [W, '#ff9aa5', R],
  OM: [W, R, G],
  JO: [G, W, R],
  LB: [R, W, G],
  IQ: [R, W, G],
  KZ: [SKY, Y, SKY],
  UZ: [B, W, G],
  AZ: [SKY, R, G],
  GE: [R, W, R],
  AM: [R, B, O],
  // Africa
  EG: [R, W, Y],
  MA: [R, G, R],
  DZ: [G, W, R],
  TN: [R, W, R],
  NG: [G, W, G],
  GH: [R, Y, G],
  KE: [R, W, G],
  ET: [G, Y, R],
  TZ: [G, Y, B],
  UG: [Y, R, Y],
  RW: [SKY, Y, G],
  ZA: [R, G, B],
  ZW: [G, Y, R],
  ZM: [G, R, O],
  SN: [G, Y, R],
  CI: [O, W, G],
  CM: [G, R, Y],
  AO: [R, Y, R],
};

const COUNTRY_CODE = /^[A-Z]{2}$/;

/** The two-letter country code from a request header, or null for anything else. */
export function countryOf(header: string | null): string | null {
  const code = header?.trim().toUpperCase() ?? '';
  return COUNTRY_CODE.test(code) ? code : null;
}

/** The colours for a country code; VoxSol's own for a country not listed, or none. */
export function flagColours(country: string | null): Trio {
  if (country === null) return HOUSE_COLOURS;
  return FLAGS[country] ?? HOUSE_COLOURS;
}

/** Every country with colours of its own, for the "try another" list. */
export const FLAG_COUNTRIES: readonly string[] = Object.keys(FLAGS);

/** The CSS variables the wave, the logo and the glow read (globals.css). */
export function flagVariables(colours: Trio): CSSProperties {
  // React's style type has no custom properties; these four are ours.
  return {
    '--wave-1': colours[0],
    '--wave-2': colours[1],
    '--wave-3': colours[2],
    '--wave-glow': glowOf(colours),
  } as CSSProperties;
}

/** The colour a glow takes: the first that is not white, which would only glare. */
export function glowOf(colours: Trio): string {
  return colours.find((colour) => colour !== W) ?? colours[0];
}
