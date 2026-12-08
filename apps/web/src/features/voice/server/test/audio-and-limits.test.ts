import { SPEND_RULES } from '@voxsol/db';
import { MAX_COMMAND_LENGTH } from '@voxsol/commands';
import { describe, expect, it } from 'vitest';
import { base64ToBytes, bytesToBase64 } from '../../base64';
import {
  MAX_AUDIO_BASE64_LENGTH,
  MAX_RECORDING_SECONDS,
  MAX_SPEECH_LENGTH,
  MAX_TRANSCRIPT_LENGTH,
  MAX_WAV_BYTES,
  SAMPLE_RATE,
} from '../../limits';
import { encodeWav, readWav, toPcm16 } from '../../wav';

function seconds(count: number): Int16Array {
  return new Int16Array(Math.round(count * SAMPLE_RATE));
}

/** A copy of a WAV with one header field changed. */
function withField(wav: Uint8Array, offset: number, value: number, size: 2 | 4): Uint8Array {
  const copy = wav.slice();
  const view = new DataView(copy.buffer);
  if (size === 2) view.setUint16(offset, value, true);
  else view.setUint32(offset, value, true);
  return copy;
}

describe('the limits', () => {
  it('match the spend guard the database enforces, and the parser', () => {
    expect(MAX_RECORDING_SECONDS).toBe(SPEND_RULES.sttMaxSeconds);
    expect(MAX_SPEECH_LENGTH).toBe(SPEND_RULES.ttsMaxCharacters);
    expect(MAX_TRANSCRIPT_LENGTH).toBe(MAX_COMMAND_LENGTH);
    expect(MAX_WAV_BYTES).toBe(44 + 15 * 32_000);
    expect(bytesToBase64(new Uint8Array(MAX_WAV_BYTES)).length).toBe(MAX_AUDIO_BASE64_LENGTH);
  });
});

describe('the WAV the routes take', () => {
  it('reads back what the browser writes, billed in whole seconds rounded up', () => {
    expect(readWav(encodeWav(seconds(1)))).toEqual({ durationMs: 1000, billedSeconds: 1 });
    expect(readWav(encodeWav(seconds(2.5)))).toEqual({ durationMs: 2500, billedSeconds: 3 });
    expect(readWav(encodeWav(seconds(15)))).toEqual({ durationMs: 15_000, billedSeconds: 15 });
  });

  it('refuses a tap, a recording past the cap, and a size the header does not state', () => {
    expect(readWav(encodeWav(seconds(0.39)))).toBeNull();
    expect(readWav(encodeWav(new Int16Array(15 * SAMPLE_RATE + 1)))).toBeNull();
    const wav = encodeWav(seconds(1));
    expect(readWav(wav.subarray(0, wav.length - 2))).toBeNull();
    const longer = new Uint8Array(wav.length + 2);
    longer.set(wav);
    expect(readWav(longer)).toBeNull();
    expect(readWav(new Uint8Array(44))).toBeNull();
  });

  it.each([
    ['another container', 0, 0x46464952 + 1, 4],
    ['a compressed format', 20, 3, 2],
    ['stereo', 22, 2, 2],
    ['44.1 kHz', 24, 44_100, 4],
    ['a byte rate that disagrees', 28, 64_000, 4],
    ['8-bit samples', 34, 8, 2],
    ['a data chunk shorter than the file', 40, 100, 4],
  ] as const)('refuses %s', (_name, offset, value, size) => {
    expect(readWav(withField(encodeWav(seconds(1)), offset, value, size))).toBeNull();
  });

  it('turns float samples into clamped 16-bit ones', () => {
    expect([...toPcm16(new Float32Array([0, 1, -1, 2, -2, 0.5]))]).toEqual([
      0, 32767, -32768, 32767, -32768, 16384,
    ]);
  });
});

describe('base64', () => {
  it('round-trips bytes, and refuses what is not base64', () => {
    const bytes = new Uint8Array(70_000).map((_, i) => i % 256);
    expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes);
    expect(base64ToBytes('***')).toBeNull();
  });
});
