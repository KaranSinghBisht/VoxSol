import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runHook } from '@/testing/run-hook';
import { browserAudioOut } from '../browser-audio-out';
import { openBrowserMicrophone } from '../browser-microphone';
import type { VoiceLanguage } from '../contract';
import type { AudioOut } from '../playback';
import type { Microphone } from '../push-to-talk';
import { usePushToTalk, useVoicePlayback } from '../use-voice';
import { speakPreview, transcribeRecording } from '../voice-api';
import type { WirePreview } from '../wire-preview';

vi.mock('@privy-io/react-auth', () => ({ getAccessToken: () => Promise.resolve('session-token') }));
vi.mock('../browser-microphone', () => ({ openBrowserMicrophone: vi.fn() }));
vi.mock('../browser-audio-out', () => ({ browserAudioOut: vi.fn() }));
vi.mock('../voice-api', () => ({ transcribeRecording: vi.fn(), speakPreview: vi.fn() }));

const openMicrophone = vi.mocked(openBrowserMicrophone);
const transcribe = vi.mocked(transcribeRecording);
const speak = vi.mocked(speakPreview);
const WAV = Uint8Array.of(1, 2, 3);

/** The page, as far as hiding it goes. */
class Page extends EventTarget {
  hidden = false;
  hide(hidden: boolean) {
    this.hidden = hidden;
    this.dispatchEvent(new Event('visibilitychange'));
  }
}
let page: Page;
let mics: { stop: ReturnType<typeof vi.fn>; cancel: ReturnType<typeof vi.fn> }[];

beforeEach(() => {
  vi.resetAllMocks();
  page = new Page();
  vi.stubGlobal('document', page);
  mics = [];
  openMicrophone.mockImplementation(() => {
    const mic = { stop: vi.fn(() => Promise.resolve(WAV)), cancel: vi.fn() };
    mics.push(mic);
    return Promise.resolve(mic as unknown as Microphone);
  });
  transcribe.mockResolvedValue({ kind: 'unavailable' });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const talk = (language: VoiceLanguage = 'en') => runHook(usePushToTalk, language);
type Talking = Awaited<ReturnType<typeof talk>>;
const press = (hook: Talking) =>
  hook.act(() => {
    hook.now().down();
  });

describe('usePushToTalk', () => {
  it('opens the microphone only on a press, and sends what was said', async () => {
    const hook = await talk();
    expect([hook.now().state.phase, openMicrophone.mock.calls.length]).toEqual(['idle', 0]);
    await press(hook);
    expect(hook.now().state.phase).toBe('listening');
    await press(hook);
    expect(transcribe).toHaveBeenCalledTimes(1);
    const [wav, language, , api] = transcribe.mock.calls[0] ?? [];
    expect([wav, language, await api?.getToken()]).toEqual([WAV, 'en', 'session-token']);
    expect(hook.now().state).toEqual({ phase: 'failed', reason: 'unavailable' });
  });

  it('listens again for a second command, with a microphone of its own', async () => {
    const hook = await talk();
    for (let turn = 0; turn < 4; turn += 1) await press(hook);
    expect([mics.length, transcribe.mock.calls.length]).toEqual([2, 2]);
  });

  it('sends in the language the page has when it is sent, not when it was first pressed', async () => {
    const hook = await talk('en');
    await press(hook);
    await hook.render('hi');
    await press(hook);
    expect(transcribe.mock.calls[0]?.[1]).toBe('hi');
  });

  it('counts a press held for half a second as hold to talk, and sends on letting go', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: 1_000 });
    const hook = await talk();
    await press(hook);
    await hook.act(() => {
      vi.setSystemTime(1_499);
      hook.now().up();
    });
    expect(hook.now().state.phase, 'a tap: it goes on listening').toBe('listening');
    await press(hook);
    await press(hook);
    await hook.act(() => {
      vi.setSystemTime(2_100);
      hook.now().up();
    });
    expect(transcribe).toHaveBeenCalledTimes(2);
  });

  it('sends by itself at the longest recording', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const hook = await talk();
    await press(hook);
    await hook.act(() => vi.advanceTimersByTime(60_000));
    expect(transcribe).toHaveBeenCalledTimes(1);
  });

  it('stops listening when the page is hidden, when told to, and when it is left', async () => {
    const hook = await talk();
    await press(hook);
    await hook.act(() => {
      page.hide(false);
    });
    expect(hook.now().state.phase, 'still in front').toBe('listening');
    await hook.act(() => {
      page.hide(true);
    });
    expect([hook.now().state.phase, mics[0]?.cancel.mock.calls.length]).toEqual(['idle', 1]);
    await press(hook);
    await hook.act(() => {
      hook.now().cancel();
    });
    expect(mics[1]?.cancel).toHaveBeenCalledTimes(1);
    await press(hook);
    await hook.leave();
    expect(mics[2]?.cancel).toHaveBeenCalledTimes(1);
    expect(transcribe).not.toHaveBeenCalled();
  });
});

describe('useVoicePlayback', () => {
  const PREVIEW = { kind: 'send' } as unknown as WirePreview;
  const OTHER = { kind: 'swap' } as unknown as WirePreview;
  let ended: () => void;
  const stopSound = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('AudioContext', vi.fn());
    vi.mocked(browserAudioOut).mockReturnValue({
      resume: () => Promise.resolve(),
      decode: () => Promise.resolve({}),
      play: (_sound: unknown, onEnded: () => void) => {
        ended = onEnded;
        return { stop: stopSound };
      },
    } as unknown as AudioOut<AudioBuffer>);
    speak.mockResolvedValue({ kind: 'ok', value: WAV });
  });

  const player = () =>
    runHook(
      ({ preview, language }: { preview: WirePreview; language: VoiceLanguage }) =>
        useVoicePlayback(preview, language),
      { preview: PREVIEW, language: 'en' },
    );

  it('offers nothing where the browser has no Web Audio', async () => {
    vi.stubGlobal('AudioContext', undefined);
    expect((await player()).now().start).toBeNull();
  });

  it('speaks the preview on screen now, in its language, until it ends', async () => {
    const hook = await player();
    await hook.render({ preview: OTHER, language: 'hi' });
    await hook.act(() => hook.now().start?.());
    expect(hook.now().state).toEqual({ phase: 'playing' });
    const [preview, language, , api] = speak.mock.calls[0] ?? [];
    expect([preview, language, await api?.getToken()]).toEqual([OTHER, 'hi', 'session-token']);
    await hook.act(() => {
      ended();
    });
    expect(hook.now().state).toEqual({ phase: 'idle' });
  });

  it('goes quiet on Stop, when the page is hidden, and when it is left', async () => {
    const hook = await player();
    const quiet: (() => Promise<void>)[] = [
      () =>
        hook.act(() => {
          hook.now().stop();
        }),
      () =>
        hook.act(() => {
          page.hide(true);
        }),
      () => hook.leave(),
    ];
    for (const [index, go] of quiet.entries()) {
      await hook.act(() => hook.now().start?.());
      expect(stopSound).toHaveBeenCalledTimes(index);
      await go();
      expect(stopSound).toHaveBeenCalledTimes(index + 1);
    }
  });
});
