'use client';

import { MAX_RECORDING_SECONDS, MIN_RECORDING_MS, SAMPLE_RATE } from './limits';
import type { Microphone } from './push-to-talk';
import { encodeWav, toPcm16 } from './wav';

/** Safari 16.4 and later: which kind of audio the page is doing (MDN, AudioSession). */
interface AudioSessionNavigator {
  readonly audioSession?: { type: string };
}

/** Browsers without an audio session (all but Safari and iOS) are left alone. */
function setSession(type: 'auto' | 'playback'): void {
  const session = (navigator as AudioSessionNavigator).audioSession;
  if (session !== undefined) session.type = type;
}

/**
 * Ends the recording's hold on the microphone, and on iOS hands audio back
 * to playback: the microphone switches the page to play-and-record, which
 * lowers the volume and can stick (WebKit bugs 236219 and 282939).
 *
 * WebKit refuses the microphone while the page is set to playback, so the
 * next `openBrowserMicrophone` sets it back to `auto` first.
 */
function release(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop();
  setSession('playback');
}

/**
 * The recording as the one WAV the routes take: decoded by the browser,
 * mixed to mono and resampled to 16 kHz in an OfflineAudioContext, cut at
 * the hard cap. Null when it is shorter than a command can be.
 */
async function toWav(recording: Blob): Promise<Uint8Array | null> {
  const context = new AudioContext();
  try {
    const decoded = await context.decodeAudioData(await recording.arrayBuffer());
    const frames = Math.min(
      Math.ceil(decoded.duration * SAMPLE_RATE),
      MAX_RECORDING_SECONDS * SAMPLE_RATE,
    );
    if ((frames * 1000) / SAMPLE_RATE < MIN_RECORDING_MS) return null;
    const offline = new OfflineAudioContext(1, frames, SAMPLE_RATE);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start();
    const rendered = await offline.startRendering();
    return encodeWav(toPcm16(rendered.getChannelData(0)));
  } finally {
    void context.close().catch(() => undefined);
  }
}

/** Why the microphone did not open: the user or a policy said no, or there is none to use. */
function openFailure(error: unknown): 'denied' | 'unavailable' {
  const denied =
    error instanceof DOMException &&
    (error.name === 'NotAllowedError' || error.name === 'SecurityError');
  return denied ? 'denied' : 'unavailable';
}

/**
 * Opens the microphone and starts recording. The browser asks for
 * permission here, the first time only: call it from the press itself. The
 * microphone stays open only while recording; stopping or cancelling closes
 * it. Nothing is kept: the WAV goes to the transcribe route once, from memory.
 */
export async function openBrowserMicrophone(): Promise<Microphone | 'denied' | 'unavailable'> {
  if (!('mediaDevices' in navigator) || typeof MediaRecorder === 'undefined') {
    return 'unavailable';
  }
  let stream: MediaStream;
  try {
    // `auto` is how the page was at the first press. Without this the second
    // recording on an iPhone fails with InvalidStateError (found 24 Dec 2026).
    setSession('auto');
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    });
  } catch (error) {
    return openFailure(error);
  }
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(stream);
    recorder.start();
  } catch {
    // No recorder for this stream: close the microphone and say so.
    release(stream);
    return 'unavailable';
  }
  return recording(recorder, stream);
}

function recording(recorder: MediaRecorder, stream: MediaStream): Microphone {
  const chunks: Blob[] = [];
  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) chunks.push(event.data);
  };
  return {
    stop: () =>
      new Promise((resolve) => {
        recorder.onstop = () => {
          release(stream);
          toWav(new Blob(chunks, { type: recorder.mimeType })).then(resolve, () => {
            resolve(null);
          });
        };
        recorder.stop();
      }),
    cancel: () => {
      recorder.onstop = null;
      recorder.ondataavailable = null;
      if (recorder.state !== 'inactive') recorder.stop();
      chunks.length = 0;
      release(stream);
    },
  };
}
