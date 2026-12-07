'use client';

import { useTranslations } from 'next-intl';
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/styles';

export const SECTIONS = ['home', 'send', 'contacts'] as const;
export type Section = (typeof SECTIONS)[number];

interface SectionSwitchProps {
  readonly value: Section;
  readonly onChange: (section: Section) => void;
}

/** A plain way between the home cards, sending and the address book: toggle buttons, today's styles. */
export function SectionSwitch({ value, onChange }: SectionSwitchProps) {
  const t = useTranslations('Sections');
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
          {t(section)}
        </button>
      ))}
    </nav>
  );
}
