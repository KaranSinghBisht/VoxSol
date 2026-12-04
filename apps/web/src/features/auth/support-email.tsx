import type { ReactNode } from 'react';

/** Where an uninvited visitor asks for an invitation. It forwards to the team's inbox. */
export const SUPPORT_EMAIL = 'support@voxsol.app';

/**
 * The address as a mailto link, for next-intl's rich text: messages write
 * `<link>{email}</link>` and pass `{ email: SUPPORT_EMAIL, link: supportLink }`,
 * so every mention links the same way.
 */
export function supportLink(chunks: ReactNode) {
  return (
    <a
      href={`mailto:${SUPPORT_EMAIL}`}
      className="rounded-sm font-medium text-foreground underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      {chunks}
    </a>
  );
}
