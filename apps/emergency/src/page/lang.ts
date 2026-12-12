import type { Lang } from './model';

/** The document language follows the language the page is showing. */
export function applyLanguage(lang: Lang, root: { lang: string }): void {
  root.lang = lang;
}
