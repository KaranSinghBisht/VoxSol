import { describe, expect, it } from 'vitest';
import { clientNetwork } from '../server/client-network';

describe('clientNetwork', () => {
  it('keeps an IPv4 address as it is', () => {
    expect(clientNetwork(' 203.0.113.9 ')).toBe('203.0.113.9');
  });

  it.each([
    ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::/64'],
    ['2001:0db8:0001:0002::ffff', '2001:db8:1:2::/64'],
    ['2001:DB8:1:2::1', '2001:db8:1:2::/64'],
    ['2001:db8::1', '2001:db8:0:0::/64'],
    ['::1', '0:0:0:0::/64'],
    ['[2001:db8:1:2::9]', '2001:db8:1:2::/64'],
    ['fe80::1%eth0', 'fe80:0:0:0::/64'],
  ])('keys the IPv6 address %s by its /64, %s', (address, network) => {
    expect(clientNetwork(address)).toBe(network);
  });

  it('treats an IPv4 address written in IPv6 as the IPv4 address', () => {
    expect(clientNetwork('::ffff:203.0.113.9')).toBe('203.0.113.9');
  });

  it.each(['1:2:3', '1::2::3', 'g::1', '1:2:3:4:5:6:7:8:9'])(
    'uses something that is not an address, %s, as it came',
    (value) => {
      expect(clientNetwork(value)).toBe(value);
    },
  );
});
