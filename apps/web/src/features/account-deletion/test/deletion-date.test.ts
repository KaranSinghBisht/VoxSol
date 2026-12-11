import { describe, expect, it, vi } from 'vitest';
import { formatDeletionDate } from '../deletion-date';

describe('the deletion date', () => {
  it('pins the calendar day to Asia/Kolkata', () => {
    const spy = vi.spyOn(Intl, 'DateTimeFormat');
    const late = formatDeletionDate('2026-12-18T18:30:00.000Z', 'en');
    const early = formatDeletionDate('2026-12-18T18:29:59.000Z', 'en');
    expect(late).toContain('19');
    expect(early).not.toContain('19');
    expect(spy).toHaveBeenCalledWith(
      'en',
      expect.objectContaining({ timeZone: 'Asia/Kolkata', dateStyle: 'long' }),
    );
    spy.mockRestore();
  });
});
