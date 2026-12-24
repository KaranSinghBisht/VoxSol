import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runHook } from '@/testing/run-hook';
import { useDeviceVoice } from '../use-device-voice';
import { useSpeaker } from '../use-speaker';

/** A browser's speech engine that never makes a sound. */
class Speech extends EventTarget {
  voices: { voiceURI: string; lang: string; localService: boolean }[] = [];
  said: { text: string; lang: string; onend: (() => void) | null }[] = [];
  speaking = false;
  pending = false;
  cancelled = 0;
  getVoices() {
    return this.voices;
  }
  speak(utterance: Speech['said'][number]) {
    this.said.push(utterance);
    this.speaking = true;
  }
  cancel() {
    this.cancelled += 1;
    this.speaking = false;
  }
}
class Page extends EventTarget {
  hidden = false;
}
const HINDI = { voiceURI: 'hindi', lang: 'hi-IN', localService: true };
let speech: Speech;
let page: Page;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  speech = new Speech();
  page = new Page();
  vi.stubGlobal('window', { speechSynthesis: speech });
  vi.stubGlobal('document', page);
  vi.stubGlobal(
    'SpeechSynthesisUtterance',
    class {
      constructor(readonly text: string) {}
    },
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('useDeviceVoice', () => {
  const voice = (tag = 'hi-IN') => runHook(useDeviceVoice, tag);

  it('follows voices the browser lists late', async () => {
    const hook = await voice();
    expect(hook.now()).toEqual({ status: 'checking' });
    await hook.act(() => {
      speech.voices = [HINDI];
      speech.dispatchEvent(new Event('voiceschanged'));
    });
    expect(hook.now()).toEqual({ status: 'ready', voiceURI: 'hindi' });
  });

  it('says there is none after three seconds of nothing, or none for the language', async () => {
    const silent = await voice();
    await silent.act(() => vi.advanceTimersByTime(2_999));
    expect(silent.now().status).toBe('checking');
    await silent.act(() => vi.advanceTimersByTime(1));
    expect(silent.now().status).toBe('none');
    speech.voices = [{ ...HINDI, lang: 'fr-FR' }];
    expect((await voice()).now().status).toBe('none');
    vi.stubGlobal('window', {});
    expect((await voice()).now().status).toBe('none');
  });
});

describe('useSpeaker', () => {
  it('speaks each sentence in turn, and is done when the last one ends', async () => {
    speech.voices = [HINDI];
    const hook = await runHook(() => useSpeaker(), undefined);
    await hook.act(() => {
      hook.now().start(['एक।', 'दो।'], 'hindi', 'hi-IN');
    });
    expect(speech.said.map(({ text, lang }) => [text, lang])).toEqual([
      ['एक।', 'hi-IN'],
      ['दो।', 'hi-IN'],
    ]);
    expect(hook.now().speaking).toBe(true);
    await hook.act(() => speech.said.at(-1)?.onend?.());
    expect(hook.now().speaking).toBe(false);
  });

  it('goes quiet on Stop, when the page is hidden, and when it is left', async () => {
    speech.voices = [HINDI];
    const hook = await runHook(() => useSpeaker(), undefined);
    const start = () =>
      hook.act(() => {
        hook.now().start(['एक।'], 'hindi', 'hi-IN');
      });
    await start();
    await hook.act(() => {
      hook.now().stop();
    });
    expect([hook.now().speaking, speech.speaking]).toEqual([false, false]);
    await start();
    await hook.act(() => {
      page.hidden = true;
      page.dispatchEvent(new Event('visibilitychange'));
    });
    expect([hook.now().speaking, speech.speaking]).toEqual([false, false]);
    page.hidden = false;
    await start();
    await hook.leave();
    expect(speech.speaking).toBe(false);
  });

  it('does nothing where the browser cannot speak', async () => {
    vi.stubGlobal('window', {});
    const hook = await runHook(() => useSpeaker(), undefined);
    await hook.act(() => {
      hook.now().start(['one.'], 'hindi', 'hi-IN');
    });
    expect([hook.now().speaking, speech.said.length]).toEqual([false, 0]);
  });
});
