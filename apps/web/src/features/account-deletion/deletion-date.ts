import type { Locale } from 'next-intl';

/**
 * The calendar day in Asia/Kolkata, the zone the rest of the app speaks in
 * (i18n/request.ts). The machine's own zone must not move the day.
 */
const ZONE = 'Asia/Kolkata';

/** The day the account will be deleted, as a person reads a date. */
export function formatDeletionDate(iso: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale, { timeZone: ZONE, dateStyle: 'long' }).format(
    new Date(iso),
  );
}
