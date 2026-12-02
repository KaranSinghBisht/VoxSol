import { notFound } from 'next/navigation';

/** Sends every unknown path under a locale to the localized not-found page. */
export default function CatchAllPage() {
  notFound();
}
