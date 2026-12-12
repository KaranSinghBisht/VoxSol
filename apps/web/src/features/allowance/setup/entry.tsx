'use client';

import { useEffect, useState, type ComponentType } from 'react';
import { ALLOWANCE_ENABLED } from '../enabled';

interface SetupProps {
  readonly userId: string;
  readonly wallet: string;
}

/** Nothing below is reached while the flag is false, and the sheet is not imported. */
export function SetupCard(props: SetupProps) {
  if (!ALLOWANCE_ENABLED) return null;
  return <SetupLoader userId={props.userId} wallet={props.wallet} />;
}

function SetupLoader(props: SetupProps) {
  const [Sheet, setSheet] = useState<ComponentType<SetupProps> | null>(null);
  useEffect(() => {
    if (!ALLOWANCE_ENABLED) return;
    let live = true;
    void import('./sheet').then((mod) => {
      if (live) setSheet(() => mod.SetupSheet);
    });
    return () => {
      live = false;
    };
  }, []);
  if (Sheet === null) return null;
  return <Sheet userId={props.userId} wallet={props.wallet} />;
}
