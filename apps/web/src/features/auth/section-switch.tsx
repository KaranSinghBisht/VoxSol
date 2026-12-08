'use client';

import { useTranslations } from 'next-intl';
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/styles';

export const SECTIONS = ['home', 'send', 'swap', 'activity', 'contacts', 'voice'] as const;
export type Section = (typeof SECTIONS)[number];

interface SectionSwitchProps {
  readonly value: Section;
  readonly onChange: (section: Section) => void;
  /** Whether the server says voice is on: only then is there a voice section. */
  readonly voice: boolean;
}

/** A plain way between the home cards, sending, swapping, activity and the address book: toggle buttons. */
export function SectionSwitch({ value, onChange, voice }: SectionSwitchProps) {
  const t = useTranslations('Sections');
  // Activity's button reads the section's own title, so the Sections
  // catalog (whose keys the send lane's tests pin) needs no new key.
  const tActivity = useTranslations('Activity');
  // Voice's button reads the voice section's own title, for the same reason.
  const tVoice = useTranslations('Voice');
  const shown = SECTIONS.filter((section) => section !== 'voice' || voice);
  return (
    <nav aria-label={t('label')} className="mt-4 flex flex-wrap gap-3">
      {shown.map((section) => (
        <button
          key={section}
          type="button"
          aria-pressed={value === section}
          className={value === section ? PRIMARY_BUTTON : SECONDARY_BUTTON}
          onClick={() => {
            onChange(section);
          }}
        >
          {section === 'activity'
            ? tActivity('title')
            : section === 'voice'
              ? tVoice('title')
              : t(section)}
        </button>
      ))}
    </nav>
  );
}
