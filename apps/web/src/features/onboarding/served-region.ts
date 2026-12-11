/**
 * Privy does not serve Cuba, Iran, North Korea, Syria, or the Crimea,
 * Donetsk and Luhansk regions of Ukraine.
 *
 * Vercel sends `x-vercel-ip-country` as ISO 3166-1 alpha-2 and
 * `x-vercel-ip-country-region` as the region part of ISO 3166-2, so Crimea
 * is `43`, not `UA-43`. ISO 3166-2:UA uses 43 for Crimea, 14 for Donetsk
 * and 09 for Luhansk. Sevastopol is 40 and is not in that list, so it stays
 * allowed. A missing header is allowed, because a local run has none. An
 * odd value is allowed and never throws.
 *
 * Only first use calls `onboardingRegion`. No other route is blocked, so an
 * existing account is not locked out of its money.
 */
export const COUNTRY_HEADER = 'x-vercel-ip-country';
export const REGION_HEADER = 'x-vercel-ip-country-region';

const BLOCKED_COUNTRIES = new Set(['CU', 'IR', 'KP', 'SY']);
/** Region portion only, and only together with country UA. */
const BLOCKED_UA_REGIONS = new Set(['43', '14', '09']);
const COUNTRY_CODE = /^[A-Z]{2}$/;
const REGION_CODE = /^[A-Z0-9]{1,3}$/;

export type RegionDecision = 'allowed' | 'blocked';

export function regionDecision(country: string | null, region: string | null): RegionDecision {
  const countryCode = token(country, COUNTRY_CODE);
  if (countryCode === null) return 'allowed';
  if (BLOCKED_COUNTRIES.has(countryCode)) return 'blocked';
  if (countryCode !== 'UA') return 'allowed';
  const regionCode = token(region, REGION_CODE);
  if (regionCode !== null && BLOCKED_UA_REGIONS.has(regionCode)) return 'blocked';
  return 'allowed';
}

function token(value: string | null, pattern: RegExp): string | null {
  if (value === null) return null;
  const trimmed = value.trim().toUpperCase();
  return pattern.test(trimmed) ? trimmed : null;
}

/** The first-use route's fixed code, or null when this request may continue. */
export function onboardingRegion(request: Request): 'region_not_served' | null {
  const decision = regionDecision(
    request.headers.get(COUNTRY_HEADER),
    request.headers.get(REGION_HEADER),
  );
  return decision === 'blocked' ? 'region_not_served' : null;
}
