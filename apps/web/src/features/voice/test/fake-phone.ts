import { vi } from 'vitest';

/**
 * For tests: a phone's microphone, as the browser gives it to a page. It
 * hears nothing: how long the recording lasted is what the page is told.
 */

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
    this.ondataavailable?.({ data: new Blob(['what was said']) });
    this.onstop?.();
  }
}

/** The browser's decoder and resampler, for a recording of this many seconds. */
function audioOf(seconds: number) {
  class Decoder {
    decodeAudioData = () => Promise.resolve({ duration: seconds });
    close = () => Promise.resolve();
  }
  class Resampler {
    readonly destination = {};
    constructor(
      _channels: number,
      private readonly frames: number,
    ) {}
    createBufferSource = () => ({ buffer: null, connect: () => undefined, start: () => undefined });
    startRendering = () =>
      Promise.resolve({ getChannelData: () => new Float32Array(this.frames).fill(0.25) });
  }
  return { Decoder, Resampler };
}

export interface FakePhone {
  readonly session: { type: string } | undefined;
  /** The session's type at each request for the microphone. */
  readonly askedWith: (string | undefined)[];
  readonly tracks: { stop: ReturnType<typeof vi.fn> }[];
}

export interface PhoneOptions {
  /** Whether it is an iPhone: only WebKit has an audio session. */
  readonly hasSession: boolean;
  /** The error the browser gives in place of the microphone. */
  readonly refuses?: string;
  readonly recorderFails?: boolean;
  /** How long the person spoke. Left out, this browser cannot decode a recording. */
  readonly speaksFor?: number;
}

/**
 * An iPhone's rule: asking for the microphone while the page is set to
 * playback is refused with InvalidStateError, whatever the person allowed.
 */
export function phone(options: PhoneOptions): FakePhone {
  const session = options.hasSession ? { type: 'auto' } : undefined;
  const askedWith: (string | undefined)[] = [];
  const tracks: FakePhone['tracks'] = [];
  const getUserMedia = (): Promise<{ getTracks: () => unknown[] }> => {
    askedWith.push(session?.type);
    if (options.refuses !== undefined) {
      return Promise.reject(new DOMException('no', options.refuses));
    }
    if (session !== undefined && !RECORDS_WITH.has(session.type)) {
      const why = 'AudioSession category is not compatible with audio capture.';
      return Promise.reject(new DOMException(why, 'InvalidStateError'));
    }
    const track = { stop: vi.fn() };
    tracks.push(track);
    return Promise.resolve({ getTracks: () => [track] });
  };
  FakeRecorder.failsToStart = options.recorderFails ?? false;
  const { locks, storage, languages } = navigator;
  vi.stubGlobal('navigator', {
    locks,
    storage,
    languages,
    mediaDevices: { getUserMedia },
    ...(session === undefined ? {} : { audioSession: session }),
  });
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  if (options.speaksFor !== undefined) {
    const { Decoder, Resampler } = audioOf(options.speaksFor);
    vi.stubGlobal('AudioContext', Decoder);
    vi.stubGlobal('OfflineAudioContext', Resampler);
  }
  return { session, askedWith, tracks };
}

/** For tests: what comes out of a phone's loudspeaker. */
export interface Loudspeaker {
  /** The sounds that have begun, by their bytes. */
  readonly begun: ArrayBuffer[];
  playing: boolean;
  /** The sound comes to its end by itself. */
  readonly finish: () => void;
}

/** Web Audio as the app uses it. It plays any sound for as long as the test lets it. */
export function loudspeaker(): Loudspeaker {
  let ended: (() => void) | null = null;
  const out: Loudspeaker = {
    begun: [],
    playing: false,
    finish: () => {
      out.playing = false;
      ended?.();
    },
  };
  class Sound {
    buffer: ArrayBuffer | null = null;
    onended: (() => void) | null = null;
    connect = () => undefined;
    start = () => {
      if (this.buffer === null) throw new Error('There is nothing to play.');
      out.begun.push(this.buffer);
      out.playing = true;
      ended = () => this.onended?.();
    };
    // As the standard has it: a sound that is stopped has ended too.
    stop = () => {
      out.finish();
    };
  }
  class Speaker {
    readonly destination = {};
    resume = () => Promise.resolve();
    decodeAudioData = (bytes: ArrayBuffer) => Promise.resolve(bytes);
    createBufferSource = () => new Sound();
  }
  vi.stubGlobal('AudioContext', Speaker);
  return out;
}
