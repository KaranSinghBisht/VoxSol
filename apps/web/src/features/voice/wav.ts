import {
  BYTES_PER_SAMPLE,
  MAX_RECORDING_SECONDS,
  MAX_WAV_BYTES,
  MIN_RECORDING_MS,
  SAMPLE_RATE,
  WAV_HEADER_BYTES,
} from './limits';

/**
 * The one audio format the voice routes take: a WAV holding 16 kHz mono
 * 16-bit PCM, with exactly a RIFF header, a 16-byte fmt chunk and a data
 * chunk. The browser writes it; the server reads its length from the header
 * and the size, so what the spend guard charges for (whole seconds of
 * audio) is known exactly before anything is sent to the provider. Shared:
 * no server-only import here.
 */

const BYTES_PER_SECOND = SAMPLE_RATE * BYTES_PER_SAMPLE;

/** Float samples from the browser's audio (-1 to 1) as 16-bit integers, clamped. */
export function toPcm16(samples: Float32Array): Int16Array {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) {
    const sample = Math.max(-1, Math.min(1, samples[i] ?? 0));
    out[i] = sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff);
  }
  return out;
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
}

/** 16 kHz mono 16-bit samples as a WAV file. */
export function encodeWav(samples: Int16Array): Uint8Array {
  const dataBytes = samples.length * BYTES_PER_SAMPLE;
  const bytes = new Uint8Array(WAV_HEADER_BYTES + dataBytes);
  const view = new DataView(bytes.buffer);
  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, WAV_HEADER_BYTES - 8 + dataBytes, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, BYTES_PER_SECOND, true);
  view.setUint16(32, BYTES_PER_SAMPLE, true);
  view.setUint16(34, 16, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataBytes, true);
  for (let i = 0; i < samples.length; i += 1) {
    view.setInt16(WAV_HEADER_BYTES + i * BYTES_PER_SAMPLE, samples[i] ?? 0, true);
  }
  return bytes;
}

/** A WAV the routes take: how long it lasts, and the whole seconds the provider bills for it. */
export interface ReadWav {
  readonly durationMs: number;
  readonly billedSeconds: number;
}

function ascii(view: DataView, offset: number, length: number): string {
  let text = '';
  for (let i = 0; i < length; i += 1) text += String.fromCharCode(view.getUint8(offset + i));
  return text;
}

/** Every header field exactly as encodeWav writes it, for a file of this size. */
function headerIsOurs(view: DataView, size: number): boolean {
  const dataBytes = size - WAV_HEADER_BYTES;
  return (
    ascii(view, 0, 4) === 'RIFF' &&
    view.getUint32(4, true) === size - 8 &&
    ascii(view, 8, 4) === 'WAVE' &&
    ascii(view, 12, 4) === 'fmt ' &&
    view.getUint32(16, true) === 16 &&
    view.getUint16(20, true) === 1 &&
    view.getUint16(22, true) === 1 &&
    view.getUint32(24, true) === SAMPLE_RATE &&
    view.getUint32(28, true) === BYTES_PER_SECOND &&
    view.getUint16(32, true) === BYTES_PER_SAMPLE &&
    view.getUint16(34, true) === 16 &&
    ascii(view, 36, 4) === 'data' &&
    view.getUint32(40, true) === dataBytes
  );
}

/**
 * The recording's length, or null for anything else: another format, a
 * header that disagrees with the size, an odd number of data bytes, or a
 * recording shorter than MIN_RECORDING_MS or longer than
 * MAX_RECORDING_SECONDS.
 */
export function readWav(bytes: Uint8Array): ReadWav | null {
  const size = bytes.byteLength;
  if (size <= WAV_HEADER_BYTES || size > MAX_WAV_BYTES) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, size);
  if (!headerIsOurs(view, size)) return null;
  const dataBytes = size - WAV_HEADER_BYTES;
  if (dataBytes % BYTES_PER_SAMPLE !== 0) return null;
  const durationMs = (dataBytes * 1000) / BYTES_PER_SECOND;
  if (durationMs < MIN_RECORDING_MS || durationMs > MAX_RECORDING_SECONDS * 1000) return null;
  return { durationMs, billedSeconds: Math.ceil(dataBytes / BYTES_PER_SECOND) };
}
