interface Ipv6 {
  /** The hex groups, "::" filled in and leading zeros dropped: 8, or 6 before an IPv4 tail. */
  readonly groups: readonly string[];
  /** An embedded IPv4 tail, such as the 203.0.113.9 of ::ffff:203.0.113.9. */
  readonly ipv4?: string;
}

const HEX_GROUP = /^[0-9a-f]{1,4}$/;
const IPV4_MAPPED = '0:0:0:0:0:ffff';

function toGroups(half: string | undefined): string[] {
  return half === undefined || half === '' ? [] : half.split(':');
}

/** An IPv6 address's groups, or null when it isn't one. */
function parseIpv6(address: string): Ipv6 | null {
  const halves = address.split('::');
  if (halves.length > 2) return null;
  const all = [...toGroups(halves[0]), ...toGroups(halves[1])];
  const last = all.at(-1);
  const ipv4 = last?.includes('.') === true ? last : undefined;
  const hexCount = all.length - (ipv4 === undefined ? 0 : 1);
  const wanted = ipv4 === undefined ? 8 : 6;
  const missing = wanted - hexCount;
  if (missing < 0 || (halves.length === 1 && missing !== 0)) return null;
  const left = toGroups(halves[0]);
  const right = toGroups(halves[1]).slice(0, ipv4 === undefined ? undefined : -1);
  const hex = [...left, ...Array<string>(missing).fill('0'), ...right];
  if (!hex.every((group) => HEX_GROUP.test(group))) return null;
  const groups = hex.map((group) => parseInt(group, 16).toString(16));
  return ipv4 === undefined ? { groups } : { groups, ipv4 };
}

/**
 * What a client's budget is keyed on: an IPv4 address as it is, and an
 * IPv6 address by its /64 network. One IPv6 subscriber usually holds a
 * whole /64, so keying on the full address would hand someone who rotates
 * through it a fresh budget for every request. An IPv4 address written in
 * IPv6 (::ffff:203.0.113.9) counts as the IPv4 address. Anything else is
 * used as it came.
 */
export function clientNetwork(address: string): string {
  const plain = (address.trim().toLowerCase().split('%')[0] ?? '').replace(/^\[|\]$/g, '');
  if (!plain.includes(':')) return plain;
  const ipv6 = parseIpv6(plain);
  if (ipv6 === null) return plain;
  if (ipv6.ipv4 !== undefined && ipv6.groups.join(':') === IPV4_MAPPED) return ipv6.ipv4;
  return `${ipv6.groups.slice(0, 4).join(':')}::/64`;
}
