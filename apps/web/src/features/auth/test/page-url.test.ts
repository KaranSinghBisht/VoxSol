import { describe, expect, it } from 'vitest';
import { pageUrlOf } from '../page-url';

describe('pageUrlOf', () => {
  it('builds an https url from the first host and the locale', () => {
    expect(pageUrlOf('voxsol.example, proxy.internal', 'https', 'hi')).toBe(
      'https://voxsol.example/hi',
    );
  });

  it('keeps http and a port for a local run', () => {
    expect(pageUrlOf('localhost:3000', 'http', 'en')).toBe('http://localhost:3000/en');
  });

  it('adds the wallet page after the locale', () => {
    expect(pageUrlOf('voxsol.example', 'https', 'en', '/wallet')).toBe(
      'https://voxsol.example/en/wallet',
    );
  });

  it('allows a missing proto by using https, and refuses a missing or odd host', () => {
    expect(pageUrlOf('voxsol.example', null, 'en')).toBe('https://voxsol.example/en');
    expect(pageUrlOf(null, 'https', 'en')).toBeNull();
    expect(pageUrlOf('', 'https', 'en')).toBeNull();
    expect(pageUrlOf('evil.com/en', 'https', 'en')).toBeNull();
    expect(pageUrlOf('bad host', 'https', 'hi')).toBeNull();
    expect(pageUrlOf('voxsol.example', 'https', 'fr')).toBeNull();
  });
});
