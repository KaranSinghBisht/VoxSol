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

/** A phone's bottom bar: icon over word. A wide screen's sidebar: icon beside word. */
const TAB = [
  'group flex min-h-16 min-w-0 flex-1 flex-col items-center justify-center gap-1 px-0.5 text-xs font-medium text-[#9ba39f]',
  'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-pressed:text-[#f1f2f1]',
  'lg:min-h-12 lg:flex-none lg:flex-row lg:justify-start lg:gap-3 lg:rounded-md lg:px-3 lg:text-base lg:text-muted-foreground lg:hover:bg-muted',
  'lg:aria-pressed:bg-primary lg:aria-pressed:text-primary-foreground',
].join(' ');

/** On a phone the chosen section's icon sits on a light square; on a wide screen the whole row is dark. */
const ICON = [
  'flex size-9 items-center justify-center rounded-md group-aria-pressed:bg-[#f1f2f1] group-aria-pressed:text-[#0d0e0e]',
  'lg:size-auto lg:group-aria-pressed:bg-transparent lg:group-aria-pressed:text-current',
].join(' ');

/** A black bar along the bottom of a phone's screen; a sidebar that stays in view on a wide one. */
const BAR = [
  'fixed inset-x-0 bottom-0 z-20 flex bg-[#0d0e0e] px-1 pb-[env(safe-area-inset-bottom)]',
  'lg:sticky lg:top-8 lg:z-auto lg:flex-col lg:gap-1 lg:bg-transparent lg:p-0',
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
 * or down the side of a wide one. It comes first in the document, so a
 * keyboard reaches it first. The page leaves room for the bar while it
 * shows (data-section-bar).
 */
export function SectionSwitch({ value, onChange, voice }: SectionSwitchProps) {
  const t = useTranslations('Sections');
  // Activity's button reads the section's own title, so the Sections
  // catalog (whose keys the send lane's tests pin) needs no new key.
  const tActivity = useTranslations('Activity');
  // Voice's button reads the voice section's own title, for the same reason.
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
                  ? tVoice('title')
                  : t(section)}
            </span>
          </button>
        );
      })}
    </nav>
  );
}
