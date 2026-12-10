import { describe, expect, it } from 'vitest';
import type { PlaybackState } from '../playback';
import { chooseSpeakers } from '../speaker';

const ready = { voice: 'on', state: 'ready' } as const;

function playback(
  phase: PlaybackState['phase'],
  hasAudio = true,
): {
  readonly state: PlaybackState;
  readonly hasAudio: boolean;
} {
  return {
    state: phase === 'failed' ? { phase, reason: 'unavailable' } : { phase },
    hasAudio,
  };
}

describe('which voice an approval sheet shows', () => {
  it('keeps the browser voice while the status is not ready', () => {
    expect(chooseSpeakers(null, playback('idle'))).toBe('browser');
    expect(chooseSpeakers({ voice: 'on', state: 'daily_limit' }, playback('idle'))).toBe('browser');
    expect(chooseSpeakers({ voice: 'on', state: 'budget_spent' }, playback('idle'))).toBe(
      'browser',
    );
  });

  it('uses the AI voice alone while it can speak', () => {
    for (const phase of ['idle', 'loading', 'playing'] as const) {
      expect(chooseSpeakers(ready, playback(phase))).toBe('ai');
    }
  });

  it('offers the browser voice too when the AI voice failed or has no audio', () => {
    expect(chooseSpeakers(ready, playback('failed'))).toBe('both');
    expect(chooseSpeakers(ready, playback('idle', false))).toBe('both');
    expect(chooseSpeakers(ready, playback('loading', false))).toBe('both');
  });
});
