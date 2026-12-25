'use client';

import type { BalanceDiff } from '@voxsol/spoken-preview';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ApprovalSheet } from '@/features/approval/approval-sheet';
import { DRAWN_ABOVE } from '@/features/approval/check-hero';
import { AskCard } from '@/features/ask/ask-card';
import { SectionSwitch, type Section } from '@/features/auth/section-switch';
import type { CurrencyCode } from '@/features/portfolio/currencies';
import { HoldingsView } from '@/features/portfolio/holdings-view';
import { PortfolioFrame } from '@/features/portfolio/portfolio-card';
import { QuickActions } from '@/features/portfolio/quick-actions';
import { TokenList } from '@/features/portfolio/token-list';
import { createCommandHandoff } from '@/features/voice/command-handoff';
import { CARD, SECONDARY_BUTTON } from '@/ui/styles';
import { PreviewExit, PreviewSetup } from './preview-allowance';
import { PreviewActivity, PreviewSend, PreviewSwap, PreviewVoice } from './preview-sections';
import { PreviewSwapCheck } from './preview-swap-check';
import { SAMPLE_HOLDINGS } from './sample-holdings';

interface PreviewProps {
  readonly preview: { readonly text: string; readonly speech: string; readonly diff: BalanceDiff };
}

/** No owner: a hand-off that holds nothing. */
const HANDOFF = createCommandHandoff(null);
const NOTHING = () => undefined;
const PLACE = {
  userId: 'preview',
  wallet: 'preview',
  handoff: HANDOFF,
  openSend: NOTHING,
  openSwap: NOTHING,
};
/** A fixed made-up time for "Updated". */
const UPDATED_AT = Date.parse('2026-12-16T10:42:00+05:30');
/** The public documentation address the spoken-preview README uses, not anyone's wallet. */
const SAMPLE_ADDRESS = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';

/** The signed-in shell around made-up money: every section but Contacts, which needs a signed book. */
export function PreviewApp({ preview }: PreviewProps) {
  const [section, setSection] = useState<Section>('home');
  const [allowance, setAllowance] = useState(false);
  return (
    <div className="flex flex-col first:-mt-8">
      <SectionSwitch value={section} voice onChange={setSection} />
      <div className={`flex min-w-0 flex-col gap-8 ${section === 'home' ? '' : 'pt-8 lg:pt-14'}`}>
        {section === 'home' && (
          <PreviewHome
            onAllowance={
              allowance
                ? null
                : () => {
                    setAllowance(true);
                  }
            }
          />
        )}
        {section === 'send' && (
          <PreviewSend>
            <PreviewCheck
              preview={preview}
              onDone={() => {
                setSection('home');
              }}
            />
          </PreviewSend>
        )}
        {section === 'swap' && (
          <PreviewSwap>
            <PreviewSwapCheck />
          </PreviewSwap>
        )}
        {section === 'activity' && <PreviewActivity />}
        {section === 'voice' && <PreviewVoice place={PLACE} />}
        {section === 'contacts' && <p className="text-muted-foreground">Not in the preview yet.</p>}
        {/* The app keeps this under every section too: Stop is never a search away. */}
        {allowance && (
          <PreviewExit
            onStopped={() => {
              setAllowance(false);
            }}
          />
        )}
      </div>
    </div>
  );
}

/** `onAllowance` is null once there is one: the card that offers it is gone then. */
function PreviewHome({ onAllowance }: { readonly onAllowance: (() => void) | null }) {
  const [currency, setCurrency] = useState<CurrencyCode>('INR');
  return (
    <div className="flex min-w-0 flex-col gap-10 lg:grid lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] lg:items-start lg:gap-x-16 lg:gap-y-14">
      <PortfolioFrame
        currency={currency}
        onCurrency={setCurrency}
        actions={<QuickActions openSend={NOTHING} openSwap={NOTHING} />}
        list={<TokenList holdings={SAMPLE_HOLDINGS} />}
      >
        <HoldingsView
          holdings={SAMPLE_HOLDINGS}
          updatedAt={UPDATED_AT}
          refreshing={false}
          problem={null}
          onRefresh={NOTHING}
        />
      </PortfolioFrame>
      <div className="flex min-w-0 flex-col gap-8">
        <AskCard
          userId="preview"
          wallet="preview"
          handoff={HANDOFF}
          openSend={NOTHING}
          openSwap={NOTHING}
        />
      </div>
      <div className="flex min-w-0 flex-col gap-8">
        <section className={CARD}>
          <h2 id="receive" className="wide text-2xl leading-snug">
            Add money
          </h2>
          <p className="font-mono text-sm break-all">{SAMPLE_ADDRESS}</p>
          <button type="button" className={`${SECONDARY_BUTTON} self-start`}>
            Copy address
          </button>
        </section>
        {onAllowance !== null && <PreviewSetup onReady={onAllowance} />}
      </div>
    </div>
  );
}

function PreviewCheck({ preview, onDone }: PreviewProps & { readonly onDone: () => void }) {
  const t = useTranslations('Send');
  return (
    <div>
      <ApprovalSheet
        from="main"
        preview={preview}
        details={
          <dl className="facts">
            <div className={DRAWN_ABOVE}>
              <dt>{t('sendsExactly')}</dt>
              <dd>1.5 USDC</dd>
            </div>
            <div className={DRAWN_ABOVE}>
              <dt>{t('recipient')}</dt>
              <dd>Mummy</dd>
            </div>
            <div>
              <dt>{t('fullAddress')}</dt>
              <dd className="font-mono text-sm break-all select-all">{SAMPLE_ADDRESS}</dd>
            </div>
            <div>
              <dt>{t('fee')}</dt>
              <dd>0.000005 SOL</dd>
            </div>
          </dl>
        }
        warnings={[]}
        notice={null}
        busy={null}
        canApprove
        onApprove={onDone}
        onCancel={onDone}
      />
    </div>
  );
}
