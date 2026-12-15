'use client';

import type { Address } from '@solana/kit';
import { formatTokenAmount } from '@voxsol/spoken-preview';
import { useTranslations } from 'next-intl';
import type { Ref } from 'react';
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/styles';
import { ALLOWANCE_TOKENS } from '../constants';
import type { Capability } from './exit-capabilities';
import { SpendLeft } from './exit-left';
import type { ActiveBlock, ExitBlock, ExitButton, ExitHeading, HoldingLine } from './exit-view';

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

function holdingAmount(line: HoldingLine): string | null {
  const token = ALLOWANCE_TOKENS.find((item) => item.symbol === line.symbol);
  if (token === undefined) return null;
  try {
    return formatTokenAmount({ mint: token.mint, baseUnits: line.baseUnits });
  } catch {
    return null;
  }
}

function Holdings({ lines }: { readonly lines: readonly HoldingLine[] }) {
  const t = useTranslations('Allowance.exit');
  return (
    <ul>
      {lines.map((line) => {
        const amount = holdingAmount(line);
        if (amount === null) return null;
        const text = line.wrapped ? t('wrappedHolding', { amount }) : amount;
        return <li key={`${line.symbol}:${String(line.wrapped)}`}>{text}</li>;
      })}
    </ul>
  );
}

function spendAmount(item: Extract<Capability, { kind: 'spend' }>): string | null {
  if (item.baseUnits === null) return null;
  const token = ALLOWANCE_TOKENS.find((row) => row.symbol === item.symbol);
  if (token === undefined) return null;
  try {
    return formatTokenAmount({ mint: token.mint, baseUnits: item.baseUnits });
  } catch {
    return null;
  }
}

function capabilityText(item: Capability, t: Phrase): string | null {
  if (item.kind === 'all') return t('canAll');
  if (item.kind === 'program') return t('canProgram');
  if (item.kind === 'contact') return t('canContact');
  if (item.kind === 'other') return t('canOther');
  if (item.baseUnits === null) return item.symbol === 'SOL' ? t('canSpendSol') : null;
  const amount = spendAmount(item);
  if (amount === null) return null;
  return t('canSpend', { amount });
}

function capabilityKey(item: Capability): string {
  if (item.kind !== 'spend') return item.kind;
  const amount = item.baseUnits === null ? 'open' : item.baseUnits.toString();
  return `spend:${item.symbol}:${amount}`;
}

function CapabilityList({ items }: { readonly items: readonly Capability[] }) {
  const t = useTranslations('Allowance.exit');
  if (items.length === 0) return null;
  return (
    <ul>
      {items.map((item) => {
        const text = capabilityText(item, t);
        if (text === null) return null;
        return <li key={capabilityKey(item)}>{text}</li>;
      })}
    </ul>
  );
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
    <section className="flex flex-col gap-3" aria-labelledby={titleId}>
      <h2
        id={titleId}
        ref={headingRef}
        tabIndex={-1}
        className="text-lg font-semibold outline-none"
      >
        {t(HEADING_KEY[block.heading])}
      </h2>
      {block.balancesUnknown ? (
        <p>{t('holdingsUnknown')}</p>
      ) : (
        <div className="flex flex-col gap-1">
          <p className="font-medium">{t('holdingsLabel')}</p>
          <Holdings lines={block.holdings} />
        </div>
      )}
      {block.left.length > 0 && <SpendLeft lines={block.left} slot={block.slot} />}
      <CapabilityList items={block.capabilities} />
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
      <p className="break-all text-sm text-muted-foreground">{config}</p>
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
