import { crc32, deflateRawSync } from 'node:zlib';

export interface ZipFile {
  readonly name: string;
  readonly content: Uint8Array;
  /** 8 (deflate, the default) or 0 (stored). */
  readonly method?: number;
}

/**
 * A ZIP archive in the layout OFAC's SDN_XML.ZIP uses: for each file a
 * local header (sizes and CRC filled in, no data descriptor) and its data,
 * then the central directory and the end record. Written from the format
 * specification (PKWARE APPNOTE 4.3), for tests only.
 */
export function buildZip(files: readonly ZipFile[]): Uint8Array {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const method = file.method ?? 8;
    const data = method === 8 ? deflateRawSync(file.content) : file.content;
    const name = new TextEncoder().encode(file.name);
    const fields = {
      method,
      crc: crc32(file.content),
      compressed: data.byteLength,
      size: file.content.byteLength,
    };
    const local = header(30, 0x04034b50, name, (view) => {
      writeCommon(view, 6, fields);
    });
    central.push(
      header(46, 0x02014b50, name, (view) => {
        writeCommon(view, 8, fields);
        view.setUint32(42, offset, true);
      }),
    );
    parts.push(local, data);
    offset += local.byteLength + data.byteLength;
  }
  const directory = concat(central);
  const end = new Uint8Array(22);
  const view = new DataView(end.buffer);
  view.setUint32(0, 0x06054b50, true);
  view.setUint16(8, files.length, true);
  view.setUint16(10, files.length, true);
  view.setUint32(12, directory.byteLength, true);
  view.setUint32(16, offset, true);
  return concat([...parts, directory, end]);
}

interface Fields {
  readonly method: number;
  readonly crc: number;
  readonly compressed: number;
  readonly size: number;
}

/** Flags, method, time, date, CRC and sizes, starting at the flags field. */
function writeCommon(view: DataView, flagsAt: number, fields: Fields): void {
  view.setUint16(flagsAt, 0, true);
  view.setUint16(flagsAt + 2, fields.method, true);
  view.setUint32(flagsAt + 8, fields.crc, true);
  view.setUint32(flagsAt + 12, fields.compressed, true);
  view.setUint32(flagsAt + 16, fields.size, true);
}

function header(
  size: number,
  signature: number,
  name: Uint8Array,
  fill: (view: DataView) => void,
): Uint8Array {
  const bytes = new Uint8Array(size + name.byteLength);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, signature, true);
  view.setUint16(size === 30 ? 26 : 28, name.byteLength, true);
  fill(view);
  bytes.set(name, size);
  return bytes;
}

export function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
}
