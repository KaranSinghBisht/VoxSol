import { describe, expect, it } from 'vitest';
import {
  currencyOptions,
  defaultCurrency,
  formatMoney,
  isSupportedCurrency,
  SUPPORTED_CURRENCIES,
} from '../currencies';

describe('SUPPORTED_CURRENCIES', () => {
  it("lists Frankfurter's 30 currencies once each, USD and INR among them", () => {
    expect(SUPPORTED_CURRENCIES).toHaveLength(30);
    expect(new Set(SUPPORTED_CURRENCIES).size).toBe(30);
    expect(SUPPORTED_CURRENCIES).toContain('USD');
    expect(SUPPORTED_CURRENCIES).toContain('INR');
  });

  it('holds only three-letter ISO codes, in order', () => {
    expect(SUPPORTED_CURRENCIES.every((code) => /^[A-Z]{3}$/.test(code))).toBe(true);
    expect([...SUPPORTED_CURRENCIES].sort()).toEqual([...SUPPORTED_CURRENCIES]);
  });
});

describe('isSupportedCurrency', () => {
  it.each(['INR', 'USD', 'EUR', 'ISK'])('accepts %s', (code) => {
    expect(isSupportedCurrency(code)).toBe(true);
  });

  it.each(['inr', 'BGN', 'RUB', 'AED', '', 'INR ', 'constructor'])('refuses %j', (code) => {
    expect(isSupportedCurrency(code)).toBe(false);
  });
});

describe('defaultCurrency', () => {
  it.each([
    [['en-IN'], 'INR'],
    [['hi-IN'], 'INR'],
    [['en-US'], 'USD'],
    [['en-GB'], 'GBP'],
    [['de-DE'], 'EUR'],
    [['fr-BE'], 'EUR'],
    [['bg-BG'], 'EUR'],
    [['hr-HR'], 'EUR'],
    [['ca-AD'], 'EUR'],
    [['ja-JP'], 'JPY'],
    [['pt-BR'], 'BRL'],
    [['es-MX'], 'MXN'],
    [['en-SG'], 'SGD'],
    [['en-AU'], 'AUD'],
    [['fr-CA'], 'CAD'],
    [['de-CH'], 'CHF'],
    [['zh-CN'], 'CNY'],
    [['zh-Hant-HK'], 'HKD'],
    [['id-ID'], 'IDR'],
    [['he-IL'], 'ILS'],
    [['ko-KR'], 'KRW'],
    [['ms-MY'], 'MYR'],
    [['nb-NO'], 'NOK'],
    [['en-NZ'], 'NZD'],
    [['fil-PH'], 'PHP'],
    [['pl-PL'], 'PLN'],
    [['ro-RO'], 'RON'],
    [['sv-SE'], 'SEK'],
    [['th-TH'], 'THB'],
    [['tr-TR'], 'TRY'],
    [['en-ZA'], 'ZAR'],
    [['cs-CZ'], 'CZK'],
    [['da-DK'], 'DKK'],
    [['hu-HU'], 'HUF'],
    [['is-IS'], 'ISK'],
  ])('maps %j to %s', (languages, currency) => {
    expect(defaultCurrency(languages)).toBe(currency);
  });

  it('maps Hindi without a region to INR', () => {
    expect(defaultCurrency(['hi'])).toBe('INR');
  });

  it('falls back to USD for a language without a region, or nothing at all', () => {
    expect(defaultCurrency(['en'])).toBe('USD');
    expect(defaultCurrency(['fr'])).toBe('USD');
    expect(defaultCurrency([])).toBe('USD');
  });

  it('falls back to USD for a region without a supported currency', () => {
    expect(defaultCurrency(['ar-AE'])).toBe('USD');
    expect(defaultCurrency(['es-419'])).toBe('USD');
  });

  it('takes the first tag that names a currency, in order of preference', () => {
    expect(defaultCurrency(['en', 'en-IN', 'en-US'])).toBe('INR');
    expect(defaultCurrency(['en-US', 'hi'])).toBe('USD');
    expect(defaultCurrency(['en', 'hi'])).toBe('INR');
  });

  it('skips malformed tags, and reads one written with an underscore', () => {
    expect(defaultCurrency(['', 'not a tag!', 'en-IN'])).toBe('INR');
    expect(defaultCurrency(['en_GB'])).toBe('GBP');
  });

  it('prefers the time zone, since many people in India browse in en-GB or en-US', () => {
    expect(defaultCurrency(['en-GB', 'en-US', 'en'], 'Asia/Calcutta')).toBe('INR');
    expect(defaultCurrency(['en-US'], 'Asia/Kolkata')).toBe('INR');
    expect(defaultCurrency(['en-US'], 'Europe/London')).toBe('GBP');
    expect(defaultCurrency(['en-IN'], 'Europe/Berlin')).toBe('EUR');
  });

  it('falls back to the languages for a time zone it does not place', () => {
    expect(defaultCurrency(['en-GB'], 'Etc/UTC')).toBe('GBP');
    expect(defaultCurrency(['hi'], 'Asia/Dubai')).toBe('INR');
    expect(defaultCurrency(['en'], 'Antarctica/Troll')).toBe('USD');
  });

  it('maps every time zone it knows to a supported currency', () => {
    const zones = ['Asia/Tokyo', 'Asia/Singapore', 'America/Sao_Paulo', 'Pacific/Auckland'];
    for (const zone of zones) {
      expect(SUPPORTED_CURRENCIES).toContain(defaultCurrency([], zone));
    }
  });
});

describe('formatMoney', () => {
  it('groups rupees the Indian way in English and in Hindi', () => {
    expect(formatMoney(12345678.9, 'INR', 'en')).toBe('₹1,23,45,678.90');
    expect(formatMoney(12345678.9, 'INR', 'hi')).toBe('₹1,23,45,678.90');
  });

  it('formats other currencies in the UI language', () => {
    expect(formatMoney(1234567.891, 'USD', 'en')).toBe('$1,234,567.89');
    expect(formatMoney(1234.5, 'EUR', 'en')).toBe('€1,234.50');
    expect(formatMoney(1, 'CAD', 'en')).toBe('CA$1.00');
  });

  it("uses each currency's own decimals", () => {
    expect(formatMoney(1234.5, 'JPY', 'en')).toBe('¥1,235');
    expect(formatMoney(1234.5, 'KRW', 'en')).toBe('₩1,235');
  });

  it('shows zero as zero', () => {
    expect(formatMoney(0, 'INR', 'en')).toBe('₹0.00');
    expect(formatMoney(0, 'USD', 'en')).toBe('$0.00');
  });
});

describe('currencyOptions', () => {
  it('labels every supported currency with its code and its name in English', () => {
    const options = currencyOptions('en');
    expect(options.map((option) => option.code)).toEqual([...SUPPORTED_CURRENCIES]);
    expect(options).toContainEqual({ code: 'INR', label: 'INR · Indian Rupee' });
    expect(options).toContainEqual({ code: 'USD', label: 'USD · US Dollar' });
  });

  it('names the currencies in Hindi on Hindi pages', () => {
    expect(currencyOptions('hi')).toContainEqual({ code: 'INR', label: 'INR · भारतीय रुपया' });
  });
});
