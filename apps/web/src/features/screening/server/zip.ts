import 'server-only';
import { crc32, inflateRawSync } from 'node:zlib';

/**
 * Reads a ZIP archive that holds exactly one file, such as OFAC's
 * SDN_XML.ZIP (2.5 MB for the 28 MB SDN.XML inside it, which OFAC offers
 * "to help regular users of the SDN.XML file reduce their bandwidth
 * consumption"). Node's own zlib does the inflating, so no dependency is
 * needed. Sizes, offsets and the checksum come from the central directory,
 * the part of the archive that is written last, so a cut-off download fails
 * here instead of yielding part of a file.
 */

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const EOCD_SIZE = 22;
const CENTRAL_HEADER_SIZE = 46;
const LOCAL_HEADER_SIZE = 30;
/** The archive comment can be up to 65,535 bytes, so the end record is searched for within that. */
const MAX_COMMENT = 0xffff;
const ZIP64_MARKER = 0xffffffff;
const STORED = 0;
const DEFLATED = 8;

/**
 * - not_zip: no end-of-archive record, as when the download was cut short
 * - not_single_file: zero files, or more than one
 * - unsupported: ZIP64, encryption or a compression method other than deflate
 * - unexpected_name: the file inside isn't the one expected
 * - too_large: the file inside is bigger than the caller allows
 * - corrupt: a header, size or checksum doesn't match
 */
export type ZipProblem =
  'not_zip' | 'not_single_file' | 'unsupported' | 'unexpected_name' | 'too_large' | 'corrupt';

export class ZipError extends Error {
  override readonly name = 'ZipError';
  readonly problem: ZipProblem;

  constructor(problem: ZipProblem) {
    super(`zip: ${problem}`);
    this.problem = problem;
  }
}

export interface ZippedFile {
  readonly name: string;
  readonly bytes: Uint8Array;
}

interface Entry {
  readonly name: string;
  readonly method: number;
  readonly flags: number;
  readonly crc: number;
  readonly compressedSize: number;
  readonly size: number;
  readonly localOffset: number;
}

export interface ZipExpectation {
  /** The file's exact name, case included, such as "SDN.XML". */
  readonly name: string;
  /** The most bytes the file may hold, checked before and while inflating. */
  readonly maxBytes: number;
}

/** The one file in `archive`, checked against its name, size and CRC-32, or a ZipError. */
export function readSingleFileZip(archive: Uint8Array, expected: ZipExpectation): ZippedFile {
  const { maxBytes } = expected;
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  const entry = centralEntry(view, archive);
  if (entry.name !== expected.name) throw new ZipError('unexpected_name');
  if (entry.size > maxBytes) throw new ZipError('too_large');
  const data = entryData(view, archive, entry);
  const bytes = entry.method === STORED ? data : inflate(data, maxBytes);
  if (bytes.byteLength !== entry.size || crc32(bytes) !== entry.crc) throw new ZipError('corrupt');
  return { name: entry.name, bytes };
}

function endRecordOffset(view: DataView): number {
  const lowest = Math.max(0, view.byteLength - EOCD_SIZE - MAX_COMMENT);
  for (let at = view.byteLength - EOCD_SIZE; at >= lowest; at -= 1) {
    if (view.getUint32(at, true) === EOCD_SIGNATURE) return at;
  }
  throw new ZipError('not_zip');
}

function centralEntry(view: DataView, archive: Uint8Array): Entry {
  const end = endRecordOffset(view);
  if (view.getUint16(end + 10, true) !== 1) throw new ZipError('not_single_file');
  const at = view.getUint32(end + 16, true);
  if (at === ZIP64_MARKER) throw new ZipError('unsupported');
  if (at + CENTRAL_HEADER_SIZE > end || view.getUint32(at, true) !== CENTRAL_SIGNATURE) {
    throw new ZipError('corrupt');
  }
  const nameLength = view.getUint16(at + 28, true);
  const entry: Entry = {
    flags: view.getUint16(at + 8, true),
    method: view.getUint16(at + 10, true),
    crc: view.getUint32(at + 16, true),
    compressedSize: view.getUint32(at + 20, true),
    size: view.getUint32(at + 24, true),
    localOffset: view.getUint32(at + 42, true),
    name: new TextDecoder().decode(archive.subarray(at + 46, at + 46 + nameLength)),
  };
  checkSupported(entry);
  return entry;
}

function checkSupported(entry: Entry): void {
  const encrypted = (entry.flags & 0x1) !== 0;
  const zip64 = [entry.compressedSize, entry.size, entry.localOffset].includes(ZIP64_MARKER);
  const method = entry.method === STORED || entry.method === DEFLATED;
  if (encrypted || zip64 || !method) throw new ZipError('unsupported');
}

/** The entry's compressed bytes, found through its local header. */
function entryData(view: DataView, archive: Uint8Array, entry: Entry): Uint8Array {
  const at = entry.localOffset;
  if (at + LOCAL_HEADER_SIZE > view.byteLength || view.getUint32(at, true) !== LOCAL_SIGNATURE) {
    throw new ZipError('corrupt');
  }
  const start =
    at + LOCAL_HEADER_SIZE + view.getUint16(at + 26, true) + view.getUint16(at + 28, true);
  const finish = start + entry.compressedSize;
  if (finish > view.byteLength) throw new ZipError('corrupt');
  return archive.subarray(start, finish);
}

function inflate(data: Uint8Array, maxBytes: number): Uint8Array {
  try {
    const inflated = inflateRawSync(data, { maxOutputLength: maxBytes });
    // A plain view of the same bytes, so callers get a Uint8Array and not a Node Buffer.
    return new Uint8Array(inflated.buffer, inflated.byteOffset, inflated.byteLength);
  } catch (error) {
    // zlib's own message describes the stream, never anything secret; its code says enough.
    const tooLarge = error instanceof RangeError || hasCode(error, 'ERR_BUFFER_TOO_LARGE');
    throw new ZipError(tooLarge ? 'too_large' : 'corrupt');
  }
}

function hasCode(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === code;
}
