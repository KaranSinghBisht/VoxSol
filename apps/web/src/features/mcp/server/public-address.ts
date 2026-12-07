import 'server-only';
import { BlockList, isIP } from 'node:net';

/**
 * Special-use IPv4 blocks (RFC 6890 and the IANA special-purpose registry,
 * read 7 Dec 2026): this network, private, shared (CGNAT), loopback, link
 * local (cloud metadata lives at 169.254.169.254), protocol assignments,
 * documentation, 6to4 relay, benchmarking, multicast, reserved and broadcast.
 */
const IPV4_SPECIAL: readonly (readonly [string, number])[] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

/**
 * IPv6 is checked the other way round: only global unicast (2000::/3) is
 * public, minus the special blocks inside it: IETF protocol assignments
 * (Teredo among them), documentation, 6to4 (which embeds an IPv4 address),
 * and the newer documentation block. Loopback, link local, unique local,
 * multicast, IPv4-mapped and NAT64 addresses all fall outside 2000::/3.
 */
const IPV6_GLOBAL: readonly [string, number] = ['2000::', 3];
const IPV6_SPECIAL: readonly (readonly [string, number])[] = [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
];

function blockList(entries: readonly (readonly [string, number])[], type: 'ipv4' | 'ipv6') {
  const list = new BlockList();
  for (const [network, prefix] of entries) list.addSubnet(network, prefix, type);
  return list;
}

const V4_SPECIAL = blockList(IPV4_SPECIAL, 'ipv4');
const V6_GLOBAL = blockList([IPV6_GLOBAL], 'ipv6');
const V6_SPECIAL = blockList(IPV6_SPECIAL, 'ipv6');

/**
 * Whether an address is on the public internet, so a server-side fetch to
 * it can't reach this machine, its cloud's metadata or runtime endpoints, or
 * a private network. Anything that is not a plain IPv4 or IPv6 address is
 * not public.
 */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !V4_SPECIAL.check(address, 'ipv4');
  if (family === 6) {
    return V6_GLOBAL.check(address, 'ipv6') && !V6_SPECIAL.check(address, 'ipv6');
  }
  return false;
}
