import type { UnknownReason } from '@voxsol/intents';
import type { Locale } from 'next-intl';
import en from '../../messages/en.json';
import hi from '../../messages/hi.json';

type Catalog = typeof en;
type ReasonKeys = keyof Catalog['UnknownReason'];

/**
 * The model answers an unclear request with an UnknownReason code, never with
 * text. This resolves to `never`, failing the check below, unless the catalog
 * has a sentence for exactly the codes @voxsol/intents defines.
 */
type CheckedCatalog = [ReasonKeys] extends [UnknownReason]
  ? [UnknownReason] extends [ReasonKeys]
    ? Catalog
    : never
  : never;

/** English is the reference: the type check fails if Hindi misses a key. */
export const MESSAGES = { en, hi } satisfies Record<Locale, CheckedCatalog>;
