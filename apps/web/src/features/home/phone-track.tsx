import type { ReactNode } from 'react';
import { PhoneSlot } from '@/features/phone/phone-slot';
import light from './landing.module.css';

interface PhoneTrackProps {
  readonly slot: string;
  /** The picture shown where the phone cannot be drawn. */
  readonly still: string;
  /** Labels around the phone, drawn over it. */
  readonly notes: ReactNode;
  readonly heading: ReactNode;
  /** The parts that scroll past while the phone stays. */
  readonly children: ReactNode;
}

const HELD = 'sticky top-16 h-[52svh] lg:top-[4.25rem] lg:h-[calc(100svh-4.25rem)]';

/**
 * A part of the page the phone stays with while its words scroll past: on a
 * wide window beside them, on a phone above them. The labels are held in a
 * second box over the first, because the phone is drawn between the two.
 */
export function PhoneTrack({ slot, still, notes, heading, children }: PhoneTrackProps) {
  return (
    <div className="lg:grid lg:grid-cols-[minmax(0,0.72fr)_minmax(0,1fr)] lg:gap-x-10">
      <div className="lg:col-start-1 lg:row-start-1">{heading}</div>
      <div className="contents lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:block">
        <div
          data-phone-pinned
          className={`${HELD} z-[19] -mx-5 bg-background px-5 lg:mx-0 lg:bg-transparent lg:px-0 ${light.pool ?? ''}`}
        >
          <PhoneSlot name={slot} still={still} className="h-full" />
        </div>
        <div
          className={`${HELD} pointer-events-none z-[21] -mt-[52svh] lg:-mt-[calc(100svh-4.25rem)]`}
        >
          {notes}
        </div>
      </div>
      <div className="lg:col-start-1 lg:row-start-2">{children}</div>
    </div>
  );
}
