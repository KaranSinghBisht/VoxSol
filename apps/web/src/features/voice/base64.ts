/**
 * Bytes to base64 and back, with the platform's btoa and atob, which both
 * the browser and Node 22 have. Shared: no server-only import here. Text
 * is checked against the strict pattern in contract.ts before it is decoded.
 */

/** Characters handed to String.fromCharCode at once: well under any engine's argument limit. */
const CHUNK = 0x8000;

export function bytesToBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += CHUNK) {
    parts.push(String.fromCharCode(...bytes.subarray(offset, offset + CHUNK)));
  }
  return btoa(parts.join(''));
}

/** The bytes, or null when the text isn't base64. */
export function base64ToBytes(text: string): Uint8Array | null {
  let binary: string;
  try {
    binary = atob(text);
  } catch {
    // Not base64: the caller refuses the input.
    return null;
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
