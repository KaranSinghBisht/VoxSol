'use client';

import { createContext, useContext, type ReactNode } from 'react';
import type { VoiceStatus } from './contract';

const VoiceStatusContext = createContext<VoiceStatus | null>(null);

interface VoiceStatusProviderProps {
  /** What the status route answered, or null while voice is off or unknown. */
  readonly status: VoiceStatus | null;
  readonly children: ReactNode;
}

/**
 * The voice status for the signed-in view, so the approval sheets know
 * whether a preview is read in VoxSol's AI voice or the browser's own.
 * Defaults to null (voice off), so a sheet outside the provider still
 * keeps the browser voice.
 */
export function VoiceStatusProvider({ status, children }: VoiceStatusProviderProps) {
  return <VoiceStatusContext value={status}>{children}</VoiceStatusContext>;
}

/** The voice status the server reported, or null while voice is off. */
export function useVoiceStatus(): VoiceStatus | null {
  return useContext(VoiceStatusContext);
}
