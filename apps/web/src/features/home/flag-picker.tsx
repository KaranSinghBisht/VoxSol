'use client';

import { useEffect, useId, useMemo, useState } from 'react';
import { flagColours, flagVariables } from '@/theme/flag-colours';
import { Select } from '@/ui/select/select';

/** Puts a country's colours on the page, or VoxSol's own for no country. */
function wear(country: string | null): void {
  const variables = flagVariables(flagColours(country));
  for (const [name, value] of Object.entries(variables)) {
    document.documentElement.style.setProperty(name, String(value));
  }
}

interface FlagPickerProps {
  /** "The wave wears your country's colours. Try another:" */
  readonly text: string;
  /** Names VoxSol's own colours in the list. */
  readonly house: string;
  /** The visitor's country, when it has colours of its own. */
  readonly detected: string | null;
  /** Every country with colours, named in the page's language by the server. */
  readonly countries: readonly (readonly [code: string, name: string])[];
}

/**
 * Lets a visitor see the wave, the glow and the logo in another country's
 * colours. It changes only this page's decoration, and leaving the page puts
 * back what the visitor really gets: their country's, as the layout set them.
 */
export function FlagPicker({ text, house, detected, countries }: FlagPickerProps) {
  const id = useId();
  const [country, setCountry] = useState(detected ?? '');
  const choose = (code: string) => {
    setCountry(code);
    wear(code === '' ? null : code);
  };
  useEffect(
    () => () => {
      wear(detected);
    },
    [detected],
  );
  const options = useMemo(
    () => [
      { value: '', label: house },
      ...countries.map(([code, name]) => ({ value: code, label: name })),
    ],
    [house, countries],
  );
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted-foreground">
      <label htmlFor={id}>{text}</label>
      <div className="text-foreground">
        <Select
          id={id}
          label={text}
          look="pill"
          value={country}
          options={options}
          onChange={choose}
        />
      </div>
    </div>
  );
}
