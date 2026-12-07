'use client';

import { useEffect, useState } from 'react';
import { signatureSupport } from './signature-support';

export type SignatureSupport = 'checking' | 'supported' | 'unsupported';

/** Whether this browser can verify signatures, asked once per page load. */
export function useSignatureSupport(): SignatureSupport {
  const [support, setSupport] = useState<SignatureSupport>('checking');
  useEffect(() => {
    let current = true;
    const settle = (supported: boolean) => {
      if (current) setSupport(supported ? 'supported' : 'unsupported');
    };
    signatureSupport().then(settle, () => {
      settle(false);
    });
    return () => {
      current = false;
    };
  }, []);
  return support;
}
