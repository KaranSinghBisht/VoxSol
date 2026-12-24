'use client';

import { useRef, type ReactNode } from 'react';
import motion from './scene.module.css';
import { useOnScreen } from './use-on-screen';

interface MovingPartProps {
  readonly className?: string;
  readonly children: ReactNode;
}

/**
 * A part of the landing page whose pictures move. Its loops stop once it has
 * left the window, so a page being read costs the phone no battery for
 * pictures nobody sees. They stop and start together, which keeps the
 * headline in step with the picture that plays it.
 */
export function MovingPart({ className = '', children }: MovingPartProps) {
  const part = useRef<HTMLDivElement>(null);
  const seen = useOnScreen(part, true);
  return (
    <div
      ref={part}
      data-away={seen ? undefined : true}
      className={`${motion.part ?? ''} ${className}`}
    >
      {children}
    </div>
  );
}
