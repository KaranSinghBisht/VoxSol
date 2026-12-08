'use client';

import { useTranslations } from 'next-intl';
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/styles';

export const SECTIONS = ['home', 'send', 'swap', 'activity', 'contacts'] as const;
export type Section = (typeof SECTIONS)[number];

interface SectionSwitchProps {
  readonly value: Section;
  readonly onChange: (section: Section) => void;
}

/** A plain way between the home cards, sending, swapping, activity and the address book: toggle buttons. */
export function SectionSwitch({ value, onChange }: SectionSwitchProps) {
  const t = useTranslations('Sections');
  // Activity's button reads the section's own title, so the Sections
  // catalog (whose keys the send lane's tests pin) needs no new key.
  const tActivity = useTranslations('Activity');
  return (
    <nav aria-label={t('label')} className="mt-4 flex flex-wrap gap-3">
      {SECTIONS.map((section) => (
        <button
          key={section}
          type="button"
          aria-pressed={value === section}
          className={value === section ? PRIMARY_BUTTON : SECONDARY_BUTTON}
          onClick={() => {
            onChange(section);
          }}
        >
          {section === 'activity' ? tActivity('title') : t(section)}
        </button>
      ))}
    </nav>
  );
}
