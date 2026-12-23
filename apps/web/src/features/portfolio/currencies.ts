import type { Locale } from 'next-intl';

/**
 * The 30 currencies Frankfurter publishes from the European Central Bank's
 * reference rates (api.frankfurter.dev/v1, checked 3 Dec 2026). Rates are
 * fetched with USD as the base, so USD's own rate is 1.
 */
export const SUPPORTED_CURRENCIES = [
  'AUD',
  'BRL',
  'CAD',
  'CHF',
  'CNY',
  'CZK',
  'DKK',
  'EUR',
  'GBP',
  'HKD',
  'HUF',
  'IDR',
  'ILS',
  'INR',
  'ISK',
  'JPY',
  'KRW',
  'MXN',
  'MYR',
  'NOK',
  'NZD',
  'PHP',
  'PLN',
  'RON',
  'SEK',
  'SGD',
  'THB',
  'TRY',
  'USD',
  'ZAR',
] as const;

export type CurrencyCode = (typeof SUPPORTED_CURRENCIES)[number];

const SUPPORTED: ReadonlySet<string> = new Set(SUPPORTED_CURRENCIES);

/** The 21 euro-area members. Bulgaria joined on 1 Jan 2026. */
const EURO_AREA = 'AT BE BG CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK'.split(' ');

/** Other places whose currency is the euro. */
const OTHER_EURO_REGIONS = 'AD MC ME SM VA XK'.split(' ');

/** Regions with a currency of their own among the supported ones. */
const NATIONAL_CURRENCIES = {
  IN: 'INR',
  US: 'USD',
  GB: 'GBP',
  JP: 'JPY',
  BR: 'BRL',
  MX: 'MXN',
  SG: 'SGD',
  AU: 'AUD',
  CA: 'CAD',
  CH: 'CHF',
  CN: 'CNY',
  HK: 'HKD',
  ID: 'IDR',
  IL: 'ILS',
  KR: 'KRW',
  MY: 'MYR',
  NO: 'NOK',
  NZ: 'NZD',
  PH: 'PHP',
  PL: 'PLN',
  RO: 'RON',
  SE: 'SEK',
  TH: 'THB',
  TR: 'TRY',
  ZA: 'ZAR',
  CZ: 'CZK',
  DK: 'DKK',
  HU: 'HUF',
  IS: 'ISK',
} as const satisfies Record<string, CurrencyCode>;

/** A language tag's region (en-IN, de-AT) to the currency people use there. */
const REGION_CURRENCY: ReadonlyMap<string, CurrencyCode> = new Map<string, CurrencyCode>([
  ...Object.entries(NATIONAL_CURRENCIES),
  ...[...EURO_AREA, ...OTHER_EURO_REGIONS].map((region) => [region, 'EUR'] as const),
]);

/** Time zones that each belong to one country, grouped by that country's currency. */
const ZONES_BY_CURRENCY: Readonly<Partial<Record<CurrencyCode, readonly string[]>>> = {
  INR: ['Asia/Kolkata', 'Asia/Calcutta'],
  USD: [
    'America/New_York',
    'America/Chicago',
    'America/Denver',
    'America/Los_Angeles',
    'America/Phoenix',
    'America/Anchorage',
    'Pacific/Honolulu',
  ],
  GBP: ['Europe/London'],
  EUR: [
    'Europe/Berlin',
    'Europe/Paris',
    'Europe/Madrid',
    'Europe/Rome',
    'Europe/Amsterdam',
    'Europe/Brussels',
    'Europe/Vienna',
    'Europe/Dublin',
    'Europe/Lisbon',
    'Europe/Helsinki',
    'Europe/Athens',
    'Europe/Sofia',
  ],
  JPY: ['Asia/Tokyo'],
  SGD: ['Asia/Singapore'],
  AUD: ['Australia/Sydney', 'Australia/Melbourne', 'Australia/Brisbane', 'Australia/Perth'],
  CAD: ['America/Toronto', 'America/Vancouver'],
  BRL: ['America/Sao_Paulo'],
  MXN: ['America/Mexico_City'],
  KRW: ['Asia/Seoul'],
  IDR: ['Asia/Jakarta'],
  PHP: ['Asia/Manila'],
  THB: ['Asia/Bangkok'],
  MYR: ['Asia/Kuala_Lumpur'],
  HKD: ['Asia/Hong_Kong'],
  CNY: ['Asia/Shanghai'],
  ZAR: ['Africa/Johannesburg'],
  TRY: ['Europe/Istanbul'],
  CHF: ['Europe/Zurich'],
  NZD: ['Pacific/Auckland'],
};

/** A browser time zone to the currency people use there. */
const TIMEZONE_CURRENCY: ReadonlyMap<string, CurrencyCode> = new Map(
  Object.entries(ZONES_BY_CURRENCY).flatMap(([currency, zones]) =>
    zones.map((zone) => [zone, currency as CurrencyCode] as const),
  ),
);

export function isSupportedCurrency(value: string): value is CurrencyCode {
  return SUPPORTED.has(value);
}

/**
 * The currency to show before the user picks one. The browser's time zone
 * comes first, because it says where someone is: many people in India browse
 * with an en-GB or en-US browser, which would otherwise give GBP or USD. Then
 * the browser's languages in order of preference: the first tag whose region
 * has a supported currency wins (en-IN gives INR), and Hindi without a region
 * gives INR. Anything else falls back to USD.
 */
export function defaultCurrency(languages: readonly string[], timeZone?: string): CurrencyCode {
  const fromZone = timeZone === undefined ? undefined : TIMEZONE_CURRENCY.get(timeZone);
  if (fromZone !== undefined) return fromZone;
  for (const tag of languages) {
    const currency = currencyForTag(tag);
    if (currency !== null) return currency;
  }
  return 'USD';
}

function currencyForTag(tag: string): CurrencyCode | null {
  const locale = parseLanguageTag(tag);
  if (locale === null) return null;
  if (locale.region !== undefined) return REGION_CURRENCY.get(locale.region) ?? null;
  return locale.language === 'hi' ? 'INR' : null;
}

function parseLanguageTag(tag: string): Intl.Locale | null {
  try {
    // Some platforms write tags with an underscore (en_IN).
    return new Intl.Locale(tag.replaceAll('_', '-'));
  } catch (error) {
    // A malformed tag says nothing about the currency; the next tag might.
    if (error instanceof RangeError) return null;
    throw error;
  }
}

/**
 * Money in a currency, in the UI's language. Rupees always use Indian digit
 * grouping (₹1,23,456.78), whether the page is in English or Hindi.
 */
export function formatMoney(value: number, currency: CurrencyCode, uiLocale: Locale): string {
  const locale = currency === 'INR' ? `${uiLocale}-IN` : uiLocale;
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(value);
}

/** The same amount as formatMoney, split before the decimal sign so the paise or cents can be set smaller. */
export function formatMoneyParts(
  value: number,
  currency: CurrencyCode,
  uiLocale: Locale,
): { readonly whole: string; readonly fraction: string } {
  const locale = currency === 'INR' ? `${uiLocale}-IN` : uiLocale;
  const parts = new Intl.NumberFormat(locale, { style: 'currency', currency }).formatToParts(value);
  const decimal = parts.findIndex((part) => part.type === 'decimal');
  if (decimal === -1) return { whole: parts.map((part) => part.value).join(''), fraction: '' };
  return {
    whole: parts
      .slice(0, decimal)
      .map((part) => part.value)
      .join(''),
    fraction: parts
      .slice(decimal)
      .map((part) => part.value)
      .join(''),
  };
}

export interface CurrencyOption {
  readonly code: CurrencyCode;
  /** The code and its name in the UI's language, such as "INR · Indian Rupee". */
  readonly label: string;
}

/** Every supported currency, labelled for a picker in the UI's language. */
export function currencyOptions(uiLocale: Locale): readonly CurrencyOption[] {
  const names = new Intl.DisplayNames([uiLocale], { type: 'currency' });
  return SUPPORTED_CURRENCIES.map((code) => {
    const name = names.of(code);
    return { code, label: name === undefined || name === code ? code : `${code} · ${name}` };
  });
}
