import type { NewAuditEntry } from '../../src/audit/audit-entry.ts';
import { signature, SOL_MINT, swapProposal, USDC_MINT } from './fixtures.ts';

/** The entries the plan's audit log records for one swap (the transcript goes through appendTranscript). */
export function swapTrail(proposalId: string): NewAuditEntry[] {
  return [
    { kind: 'intent', proposalId, data: { source: 'voice', intent: swapProposal().intent } },
    {
      kind: 'simulation',
      proposalId,
      data: {
        changes: [
          { mint: SOL_MINT, delta: '-500000000' },
          { mint: USDC_MINT, delta: '71185000' },
        ],
        feeLamports: '5000',
      },
    },
    {
      kind: 'approval',
      proposalId,
      data: {
        method: 'passkey',
        inputMint: SOL_MINT,
        inputAmount: '500000000',
        outputMint: USDC_MINT,
        minOutputAmount: '60000000',
        recipientAddress: null,
        maxFeeLamports: '100000',
      },
    },
    { kind: 'signature', proposalId, data: { signature: signature('swap') } },
    { kind: 'outcome', proposalId, data: { status: 'finalized', slot: '312345678', code: null } },
  ];
}
