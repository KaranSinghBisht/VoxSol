'use client';

import { useTranslations } from 'next-intl';
import type { ComponentType } from 'react';
import { ActivityIcon, ContactsIcon, HomeIcon, SendIcon, SwapIcon, VoiceIcon } from '@/ui/icons';

export const SECTIONS = ['home', 'send', 'swap', 'activity', 'contacts', 'voice'] as const;
export type Section = (typeof SECTIONS)[number];

const ICONS: Readonly<Record<Section, ComponentType>> = {
  home: HomeIcon,
  send: SendIcon,
  swap: SwapIcon,
  activity: ActivityIcon,
  contacts: ContactsIcon,
  voice: VoiceIcon,
};

/** A phone's bottom bar: icon over word. A wide screen's row: icon beside word, the chosen one underlined. */
const TAB = [
  'group relative flex min-h-16 min-w-0 flex-1 flex-col items-center justify-center gap-1 px-0.5 text-xs font-medium text-muted-foreground',
  'transition-colors hover:text-foreground aria-pressed:text-foreground',
  'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
  'lg:min-h-14 lg:flex-none lg:flex-row lg:gap-2.5 lg:px-4 lg:text-base lg:first:-ms-4',
  "lg:after:absolute lg:after:inset-x-4 lg:after:bottom-0 lg:after:h-0.5 lg:after:bg-foreground lg:after:opacity-0 lg:after:content-[''] lg:aria-pressed:after:opacity-100",
].join(' ');

/** On a phone the chosen section's icon sits on a light square. */
const ICON = [
  'flex size-9 items-center justify-center rounded-md group-aria-pressed:bg-primary group-aria-pressed:text-primary-foreground',
  'lg:size-auto lg:group-aria-pressed:bg-transparent lg:group-aria-pressed:text-current lg:[&_svg]:size-5',
].join(' ');

/** Black: along the bottom of a phone's screen, and across the top of a wide one, where it stays in view. */
const BAR = [
  'on-dark fixed inset-x-0 bottom-0 z-20 flex px-1 pb-[env(safe-area-inset-bottom)] dark:shadow-none',
  'lg:sticky lg:top-0 lg:mx-[calc(50%-50vw)] lg:border-t lg:border-border lg:px-[calc(50vw-50%)] lg:pb-0',
].join(' ');

interface SectionSwitchProps {
  readonly value: Section;
  readonly onChange: (section: Section) => void;
  /** Whether the server says voice is on: only then is there a voice section. */
  readonly voice: boolean;
}

/**
 * The way between the home cards, sending, swapping, activity and the
 * address book: toggle buttons in a bar at the bottom of a phone's screen,
 * or in a row under the header of a wide one. It comes first in the document, so a
 * keyboard reaches it first. The page leaves room for the bar while it
 * shows (data-section-bar).
 */
export function SectionSwitch({ value, onChange, voice }: SectionSwitchProps) {
  const t = useTranslations('Sections');
  // Activity's button reads the section's own title, so the Sections
  // catalog (whose keys the send lane's tests pin) needs no new key.
  const tActivity = useTranslations('Activity');
  // Voice's reads a word short enough for a phone's bar: its title is not.
  const tVoice = useTranslations('Voice');
  const shown = SECTIONS.filter((section) => section !== 'voice' || voice);
  return (
    <nav aria-label={t('label')} data-section-bar className={BAR}>
      {shown.map((section) => {
        const SectionIcon = ICONS[section];
        return (
          <button
            key={section}
            type="button"
            aria-pressed={value === section}
            className={TAB}
            onClick={() => {
              onChange(section);
            }}
          >
            <span className={ICON}>
              <SectionIcon />
            </span>
            <span className="max-w-full truncate">
              {section === 'activity'
                ? tActivity('title')
                : section === 'voice'
                  ? tVoice('tab')
                  : t(section)}
            </span>
          </button>
        );
      })}
    </nav>
  );
}
