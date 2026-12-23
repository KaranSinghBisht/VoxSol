import { afterEach, describe, expect, it, vi } from 'vitest';
import { openBrowserMicrophone } from '../browser-microphone';
import type { Microphone } from '../push-to-talk';

/** What a page may record with, as WebKit 26 answered when it was measured on 24 Dec 2026. */
const RECORDS_WITH = new Set(['auto', 'play-and-record']);

class FakeRecorder {
  static failsToStart = false;
  state: 'inactive' | 'recording' = 'inactive';
  mimeType = 'audio/mp4';
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  start(): void {
    if (FakeRecorder.failsToStart) throw new DOMException('no', 'NotSupportedError');
    this.state = 'recording';
  }
  stop(): void {
    this.state = 'inactive';
    this.onstop?.();
  }
}

interface FakePhone {
  readonly session: { type: string } | undefined;
  /** The session's type at each request for the microphone. */
  readonly askedWith: (string | undefined)[];
  readonly tracks: { stop: ReturnType<typeof vi.fn> }[];
}

/**
 * An iPhone's rule: asking for the microphone while the page is set to
 * playback is refused with InvalidStateError, whatever the person allowed.
 * `hasSession: false` is every browser that is not WebKit.
 */
function phone(options: { hasSession: boolean; refuses?: string }): FakePhone {
  const session = options.hasSession ? { type: 'auto' } : undefined;
  const askedWith: (string | undefined)[] = [];
  const tracks: FakePhone['tracks'] = [];
  const getUserMedia = (): Promise<{ getTracks: () => unknown[] }> => {
    askedWith.push(session?.type);
    if (options.refuses !== undefined) {
      return Promise.reject(new DOMException('no', options.refuses));
    }
    if (session !== undefined && !RECORDS_WITH.has(session.type)) {
      return Promise.reject(
        new DOMException(
          'AudioSession category is not compatible with audio capture.',
          'InvalidStateError',
        ),
      );
    }
    const track = { stop: vi.fn() };
    tracks.push(track);
    return Promise.resolve({ getTracks: () => [track] });
  };
  vi.stubGlobal('navigator', {
    mediaDevices: { getUserMedia },
    ...(session === undefined ? {} : { audioSession: session }),
  });
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  return { session, askedWith, tracks };
}

function opened(answer: Microphone | 'denied' | 'unavailable'): Microphone {
  if (typeof answer === 'string') throw new Error(`The microphone did not open: ${answer}.`);
  return answer;
}

afterEach(() => {
  vi.unstubAllGlobals();
  FakeRecorder.failsToStart = false;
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
    const iphone = phone({ hasSession: true });
    FakeRecorder.failsToStart = true;
    expect(await openBrowserMicrophone()).toBe('unavailable');
    expect(iphone.tracks[0]?.stop).toHaveBeenCalledTimes(1);
    FakeRecorder.failsToStart = false;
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
