import { afterEach, describe, expect, it, vi } from 'vitest';
import { openBrowserMicrophone } from '../browser-microphone';
import type { Microphone } from '../push-to-talk';
import { phone } from './fake-phone';

function opened(answer: Microphone | 'denied' | 'unavailable'): Microphone {
  if (typeof answer === 'string') throw new Error(`The microphone did not open: ${answer}.`);
  return answer;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the microphone in a browser', () => {
  it('opens again on an iPhone after a recording was cancelled', async () => {
    const iphone = phone({ hasSession: true });
    opened(await openBrowserMicrophone()).cancel();
    opened(await openBrowserMicrophone()).cancel();
    opened(await openBrowserMicrophone()).cancel();
    expect(iphone.askedWith).toEqual(['auto', 'auto', 'auto']);
  });

  it('opens again on an iPhone after a recording was sent', async () => {
    phone({ hasSession: true });
    // There is no audio decoder here, so the recording is null. The microphone is what matters.
    expect(await opened(await openBrowserMicrophone()).stop()).toBeNull();
    expect(await opened(await openBrowserMicrophone()).stop()).toBeNull();
  });

  it('hands an iPhone back to playback and closes the microphone when a recording ends', async () => {
    const iphone = phone({ hasSession: true });
    const microphone = opened(await openBrowserMicrophone());
    expect(iphone.session?.type).toBe('auto');
    expect(iphone.tracks[0]?.stop).not.toHaveBeenCalled();
    microphone.cancel();
    expect(iphone.session?.type).toBe('playback');
    expect(iphone.tracks[0]?.stop).toHaveBeenCalledTimes(1);
  });

  it('opens again in a browser that has no audio session', async () => {
    const other = phone({ hasSession: false });
    opened(await openBrowserMicrophone()).cancel();
    opened(await openBrowserMicrophone()).cancel();
    expect(other.tracks).toHaveLength(2);
  });

  it('closes the microphone when the browser cannot record it, and opens on the next press', async () => {
    const iphone = phone({ hasSession: true, recorderFails: true });
    expect(await openBrowserMicrophone()).toBe('unavailable');
    expect(iphone.tracks[0]?.stop).toHaveBeenCalledTimes(1);
    phone({ hasSession: true });
    opened(await openBrowserMicrophone()).cancel();
  });
});

describe('a microphone that does not open', () => {
  it.each([
    ['NotAllowedError', 'denied'],
    ['SecurityError', 'denied'],
    ['NotFoundError', 'unavailable'],
    ['NotReadableError', 'unavailable'],
  ])('%s is %s', async (refuses, answer) => {
    phone({ hasSession: true, refuses });
    expect(await openBrowserMicrophone()).toBe(answer);
  });

  it('is unavailable where the browser has no microphone at all', async () => {
    vi.stubGlobal('navigator', {});
    expect(await openBrowserMicrophone()).toBe('unavailable');
  });
});
