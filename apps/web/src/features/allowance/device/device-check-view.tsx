'use client';

import { generateKeyPair, signBytes, verifySignature } from '@solana/kit';
import { canVerifySignatures } from '@voxsol/solana/verify';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { CARD, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/styles';
import {
  deviceCheckReport,
  runDeviceChecks,
  type DeviceCheckDeps,
  type DeviceCheckName,
  type DeviceCheckResult,
} from './device-check';
import { canHoldDeviceKey } from './key';
import { openDeviceKeyStore } from './store';

const MEMORY_KEY = 'voxsol-device-check';
const NAMES: readonly DeviceCheckName[] = ['verify', 'hold', 'sealed', 'kept'];

type Results = Record<DeviceCheckName, DeviceCheckResult>;

/** True when the key's bytes come out in any format. A refusal is what we want. */
async function exportable(key: CryptoKey): Promise<boolean> {
  for (const format of ['pkcs8', 'jwk'] as const) {
    try {
      await crypto.subtle.exportKey(format, key);
      return true;
    } catch {
      // Refused, as a non-extractable key must be.
    }
  }
  return false;
}

/** localStorage can throw in private browsing; then the reload check simply fails. */
const memory: DeviceCheckDeps['memory'] = {
  get: () => {
    try {
      return window.localStorage.getItem(MEMORY_KEY);
    } catch {
      return null;
    }
  },
  set: (id) => {
    try {
      if (id === null) window.localStorage.removeItem(MEMORY_KEY);
      else window.localStorage.setItem(MEMORY_KEY, id);
    } catch {
      // Nothing to remember with; the next run starts the reload check again.
    }
  },
};

const LIVE: DeviceCheckDeps = {
  canVerify: canVerifySignatures,
  canHold: () => canHoldDeviceKey(),
  store: () => openDeviceKeyStore(),
  generate: () => generateKeyPair(),
  exportable,
  sign: (key, message) => signBytes(key, message),
  verify: (key, signature, message) => verifySignature(key, signature, message),
  memory,
};

async function persisted(): Promise<boolean | null> {
  try {
    return await navigator.storage.persisted();
  } catch {
    return null;
  }
}

function summaryKey(results: Results): 'allPassed' | 'someFailed' | 'reloadToFinish' {
  const values = NAMES.map((name) => results[name]);
  if (values.includes('fail')) return 'someFailed';
  return values.includes('waiting') ? 'reloadToFinish' : 'allPassed';
}

function ResultList({ results }: { readonly results: Results }) {
  const t = useTranslations('DeviceCheck');
  return (
    <ul className="flex flex-col gap-2">
      {NAMES.map((name) => (
        <li key={name} className="flex flex-wrap justify-between gap-2 border-b border-border pb-2">
          <span>{t(`checks.${name}`)}</span>
          <strong>{t(`results.${results[name]}`)}</strong>
        </li>
      ))}
    </ul>
  );
}

/** Runs the checks on a tap and shows each result, with a report to copy. */
export function DeviceCheckView() {
  const t = useTranslations('DeviceCheck');
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<Results | null>(null);
  const [kept, setKept] = useState<boolean | null>(null);
  const [copied, setCopied] = useState(false);

  const run = async () => {
    setRunning(true);
    setCopied(false);
    const [next, storage] = await Promise.all([runDeviceChecks(LIVE), persisted()]);
    setResults(next);
    setKept(storage);
    setRunning(false);
  };

  const copy = async () => {
    if (results === null) return;
    try {
      await navigator.clipboard.writeText(deviceCheckReport(results, navigator.userAgent, kept));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <section className={CARD}>
      <h1 className="text-2xl font-bold">{t('title')}</h1>
      <p>{t('intro')}</p>
      <button
        type="button"
        className={PRIMARY_BUTTON}
        disabled={running}
        onClick={() => void run()}
      >
        {running ? t('running') : t('run')}
      </button>
      {results === null ? null : (
        <>
          <ResultList results={results} />
          <p role="status">{t(summaryKey(results))}</p>
          <p>{kept === true ? t('persisted') : t('notPersisted')}</p>
          <button type="button" className={SECONDARY_BUTTON} onClick={() => void copy()}>
            {copied ? t('copied') : t('copy')}
          </button>
        </>
      )}
    </section>
  );
}
