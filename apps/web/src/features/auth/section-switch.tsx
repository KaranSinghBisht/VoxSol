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

const TAB =
  'flex min-h-16 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 border-t-4 border-transparent px-0.5 text-xs font-medium text-muted-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-pressed:border-primary aria-pressed:text-foreground';

interface SectionSwitchProps {
  readonly value: Section;
  readonly onChange: (section: Section) => void;
  /** Whether the server says voice is on: only then is there a voice section. */
  readonly voice: boolean;
}

/**
 * The way between the home cards, sending, swapping, activity and the
 * address book: a bar of toggle buttons that stays at the bottom of the
 * screen. It comes first in the document, so a keyboard reaches it first.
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
    <nav
      aria-label={t('label')}
      className="sticky bottom-0 z-10 order-last -mx-5 flex border-t border-border bg-background pb-[env(safe-area-inset-bottom)]"
    >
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
            <SectionIcon />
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
