import { describe, expect, it } from 'vitest';
import { parseEnvelope, serializeEventEnvelope } from '../server/envelope';

const encode = (text: string) => new TextEncoder().encode(text);
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

describe('parseEnvelope', () => {
  it('reads the header and each item, by newline or by its declared length', () => {
    const body = [
      '{"dsn":"x"}',
      '{"type":"attachment","length":3}',
      'a\nb',
      '{"type":"event"}',
      '{"m":1}',
    ].join('\n');
    const envelope = parseEnvelope(encode(body));
    expect(envelope?.header).toEqual({ dsn: 'x' });
    expect(envelope?.items.map(({ type, payload }) => [type, decode(payload)])).toEqual([
      ['attachment', 'a\nb'],
      ['event', '{"m":1}'],
    ]);
  });

  it.each([
    ['an empty body', ''],
    ['a header that is not JSON', 'nope\n{}'],
    ['a header that is not an object', '[1]'],
    ['an item header without a type', '{}\n{"length":1}\nx'],
  ])('reads nothing from %s', (_, body) => {
    expect(parseEnvelope(encode(body))).toBeNull();
  });

  it('reads at most 20 items', () => {
    const item = '{"type":"session"}\n{}';
    const body = ['{}', ...Array<string>(30).fill(item)].join('\n');
    expect(parseEnvelope(encode(body))?.items).toHaveLength(20);
  });
});

describe('serializeEventEnvelope', () => {
  it('writes one event under the header', () => {
    expect(serializeEventEnvelope({ dsn: 'x' }, { m: 1 })).toBe(
      '{"dsn":"x"}\n{"type":"event"}\n{"m":1}',
    );
  });
});
