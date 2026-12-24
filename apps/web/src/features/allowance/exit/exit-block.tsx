'use client';

import type { Address } from '@solana/kit';
import { useTranslations } from 'next-intl';
import type { Ref } from 'react';
import { AllowanceIcon } from '@/ui/icons';
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/styles';
import { CapabilityList, Holdings } from './exit-holdings';
import { SpendLeft } from './exit-left';
import type { ActiveBlock, ExitBlock, ExitButton, ExitHeading } from './exit-view';

const BUTTON_KEY = { both: 'buttonBoth', stop: 'buttonStop', home: 'buttonHome' } as const;

/** A permission and an account this phone did not set up use the same button words. */
export function exitPressKey(
  heading: ExitHeading,
  ask: ExitButton,
): 'buttonBoth' | 'buttonStop' | 'buttonHome' | 'buttonBothPermission' | 'buttonStopPermission' {
  const permission = heading === 'permission' || heading === 'notMade';
  if (permission && ask === 'both') return 'buttonBothPermission';
  if (permission && ask === 'stop') return 'buttonStopPermission';
  return BUTTON_KEY[ask];
}

const HEADING_KEY = {
  aiOn: 'headingAiOn',
  moneyLeft: 'headingMoneyLeft',
  checking: 'looking',
  permission: 'headingPermission',
  notMade: 'headingNotMade',
} as const satisfies Record<ExitHeading, string>;

type Phrase = ReturnType<typeof useTranslations<'Allowance.exit'>>;

function pressLabel(t: Phrase, heading: ExitHeading, ask: ExitButton): string {
  return t(exitPressKey(heading, ask));
}

function Press({
  label,
  primary,
  enabled,
  onClick,
}: {
  readonly label: string;
  readonly primary: boolean;
  readonly enabled: boolean;
  readonly onClick: () => void;
}) {
  const className = `${primary ? PRIMARY_BUTTON : SECONDARY_BUTTON} aria-disabled:opacity-60`;
  return (
    <button
      type="button"
      className={className}
      aria-disabled={!enabled}
      onClick={() => {
        if (enabled) onClick();
      }}
    >
      {label}
    </button>
  );
}

function InItNow({ block }: { readonly block: ActiveBlock }) {
  const t = useTranslations('Allowance.exit');
  if (block.balancesUnknown) return <p>{t('holdingsUnknown')}</p>;
  return (
    <div className="flex flex-col gap-3 border-t border-dashed border-border pt-5">
      <p className="text-sm text-muted-foreground">{t('holdingsLabel')}</p>
      <Holdings lines={block.holdings} />
    </div>
  );
}

function Active({
  block,
  enabled,
  headingRef,
  onBegin,
}: {
  readonly block: ActiveBlock;
  readonly enabled: boolean;
  readonly headingRef: Ref<HTMLHeadingElement> | null;
  readonly onBegin: (ask: ExitButton) => void;
}) {
  const t = useTranslations('Allowance.exit');
  const titleId = `exit-${block.config}`;
  return (
    <section className="flex flex-col gap-6" aria-labelledby={titleId}>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <span
          aria-hidden="true"
          className="flex size-11 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground"
        >
          <AllowanceIcon />
        </span>
        <h2
          id={titleId}
          ref={headingRef}
          tabIndex={-1}
          className="wide text-xl leading-snug outline-none"
        >
          {t(HEADING_KEY[block.heading])}
        </h2>
      </div>
      <InItNow block={block} />
      {block.left.length > 0 && <SpendLeft lines={block.left} slot={block.slot} />}
      <CapabilityList items={block.capabilities} />
      <div className="flex flex-col gap-3 sm:flex-row">
        <Press
          label={pressLabel(t, block.heading, block.primary)}
          primary
          enabled={enabled}
          onClick={() => {
            onBegin(block.primary);
          }}
        />
        {block.secondary === null ? null : (
          <Secondary block={block} enabled={enabled} onBegin={onBegin} />
        )}
      </div>
    </section>
  );
}

function Secondary({
  block,
  enabled,
  onBegin,
}: {
  readonly block: ActiveBlock;
  readonly enabled: boolean;
  readonly onBegin: (ask: ExitButton) => void;
}) {
  const t = useTranslations('Allowance.exit');
  if (block.secondary === null) return null;
  const ask = block.secondary;
  return (
    <Press
      label={pressLabel(t, block.heading, ask)}
      primary={false}
      enabled={enabled}
      onClick={() => {
        onBegin(ask);
      }}
    />
  );
}

function QuietBlock({
  text,
  config,
  action,
}: {
  readonly text: string;
  readonly config: Address;
  readonly action: {
    readonly label: string;
    readonly enabled: boolean;
    readonly onClick: () => void;
  } | null;
}) {
  return (
    <section className="flex flex-col gap-3">
      <p role="alert">{text}</p>
      <p className="font-mono text-sm break-all text-muted-foreground">{config}</p>
      {action === null ? null : (
        <Press
          label={action.label}
          primary={false}
          enabled={action.enabled}
          onClick={action.onClick}
        />
      )}
    </section>
  );
}

function BlockView({
  block,
  enabled,
  headingRef,
  onBegin,
  onRetry,
  unreadable,
  unread,
  checkAgain,
}: {
  readonly block: ExitBlock;
  readonly enabled: boolean;
  readonly headingRef: Ref<HTMLHeadingElement> | null;
  readonly onBegin: (config: Address, ask: ExitButton) => void;
  readonly onRetry: () => void;
  readonly unreadable: string;
  readonly unread: string;
  readonly checkAgain: string;
}) {
  if (block.kind === 'unreadable') {
    return <QuietBlock text={unreadable} config={block.config} action={null} />;
  }
  if (block.kind === 'unread') {
    return (
      <QuietBlock
        text={unread}
        config={block.config}
        action={{ label: checkAgain, enabled, onClick: onRetry }}
      />
    );
  }
  return (
    <Active
      block={block}
      enabled={enabled}
      headingRef={headingRef}
      onBegin={(ask) => {
        onBegin(block.config, ask);
      }}
    />
  );
}

export function ExitBlocks({
  blocks,
  enabled,
  headingRef,
  onBegin,
  onRetry,
}: {
  readonly blocks: readonly ExitBlock[];
  readonly enabled: boolean;
  readonly headingRef: Ref<HTMLHeadingElement> | null;
  readonly onBegin: (config: Address, ask: ExitButton) => void;
  readonly onRetry: () => void;
}) {
  const t = useTranslations('Allowance.exit');
  const head = blocks.findIndex((block) => block.kind === 'active');
  return (
    <>
      {blocks.map((block, index) => (
        <BlockView
          key={block.config}
          block={block}
          enabled={enabled}
          headingRef={index === head ? headingRef : null}
          onBegin={onBegin}
          onRetry={onRetry}
          unreadable={t('unreadable')}
          unread={t('unread')}
          checkAgain={t('checkAgain')}
        />
      ))}
    </>
  );
}
