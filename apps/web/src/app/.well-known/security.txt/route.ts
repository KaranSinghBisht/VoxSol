import { buildSecurityTxt } from '@/security/security-txt';

// Rendered once, when the site is built, so each deployment moves the expiry
// date forward.
export const dynamic = 'force-static';

export function GET(): Response {
  return new Response(buildSecurityTxt(new Date()), {
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}
