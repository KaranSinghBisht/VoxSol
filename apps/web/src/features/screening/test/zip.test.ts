import { describe, expect, it } from 'vitest';
import { readSingleFileZip, ZipError, type ZipProblem } from '../server/zip';
import { SDN_CUT } from './sdn-fixture';
import { buildZip, concat } from './zip-builder';

const XML = new TextEncoder().encode(SDN_CUT);
const EXPECTED = { name: 'SDN.XML', maxBytes: 1024 * 1024 };

function problemOf(run: () => unknown): ZipProblem | null {
  try {
    run();
    return null;
  } catch (error) {
    if (error instanceof ZipError) return error.problem;
    throw error;
  }
}

/** Where the one central directory header starts in an archive of one file named SDN.XML. */
function centralHeader(archive: Uint8Array): number {
  return archive.byteLength - 22 - (46 + 'SDN.XML'.length);
}

describe('readSingleFileZip', () => {
  it('returns the one deflated file, byte for byte', () => {
    const file = readSingleFileZip(buildZip([{ name: 'SDN.XML', content: XML }]), EXPECTED);
    expect(file.name).toBe('SDN.XML');
    expect(file.bytes).toEqual(XML);
  });

  it('returns a stored (uncompressed) file too', () => {
    const archive = buildZip([{ name: 'SDN.XML', content: XML, method: 0 }]);
    expect(readSingleFileZip(archive, EXPECTED).bytes).toEqual(XML);
  });

  it.each(['sdn.xml', 'SDN.CSV', 'SDN_XML/SDN.XML'])('refuses a file named %s', (name) => {
    const archive = buildZip([{ name, content: XML }]);
    expect(problemOf(() => readSingleFileZip(archive, EXPECTED))).toBe('unexpected_name');
  });

  it.each([
    ['half the archive', 0.5],
    ['all but the last byte', -1],
  ])('refuses a download cut to %s', (_label, cut) => {
    const archive = buildZip([{ name: 'SDN.XML', content: XML }]);
    const end = cut < 0 ? archive.byteLength + cut : Math.floor(archive.byteLength * cut);
    expect(problemOf(() => readSingleFileZip(archive.subarray(0, end), EXPECTED))).toBe('not_zip');
  });

  it('refuses an archive whose data was damaged', () => {
    const archive = buildZip([{ name: 'SDN.XML', content: XML, method: 0 }]);
    const damaged = archive.slice();
    damaged[200] = (damaged[200] ?? 0) ^ 0xff;
    expect(problemOf(() => readSingleFileZip(damaged, EXPECTED))).toBe('corrupt');
  });

  it('refuses an archive with a chunk missing from the middle', () => {
    const archive = buildZip([{ name: 'SDN.XML', content: XML }]);
    const spliced = concat([archive.subarray(0, 100), archive.subarray(400)]);
    expect(problemOf(() => readSingleFileZip(spliced, EXPECTED))).toBe('corrupt');
  });

  it('refuses a stored file larger than allowed by its declared size', () => {
    // Stored, so nothing is inflated: only the check of the declared size can refuse it.
    const archive = buildZip([{ name: 'SDN.XML', content: XML, method: 0 }]);
    const limits = { name: 'SDN.XML', maxBytes: XML.byteLength - 1 };
    expect(problemOf(() => readSingleFileZip(archive, limits))).toBe('too_large');
    expect(readSingleFileZip(archive, { ...limits, maxBytes: XML.byteLength }).bytes).toEqual(XML);
  });

  it('stops inflating at the limit when the header understates the size', () => {
    const archive = buildZip([{ name: 'SDN.XML', content: XML }]);
    new DataView(archive.buffer).setUint32(centralHeader(archive) + 24, 100, true);
    const limits = { name: 'SDN.XML', maxBytes: 1_000 };
    expect(problemOf(() => readSingleFileZip(archive, limits))).toBe('too_large');
  });

  it('refuses an archive holding two files', () => {
    const archive = buildZip([
      { name: 'SDN.XML', content: XML },
      { name: 'README.TXT', content: new TextEncoder().encode('hello') },
    ]);
    expect(problemOf(() => readSingleFileZip(archive, EXPECTED))).toBe('not_single_file');
  });

  it('refuses something that is not a ZIP at all', () => {
    expect(problemOf(() => readSingleFileZip(XML, EXPECTED))).toBe('not_zip');
    expect(problemOf(() => readSingleFileZip(new Uint8Array(0), EXPECTED))).toBe('not_zip');
  });

  it('refuses a compression method other than deflate', () => {
    const archive = buildZip([{ name: 'SDN.XML', content: XML, method: 0 }]);
    new DataView(archive.buffer).setUint16(centralHeader(archive) + 10, 12, true); // bzip2
    expect(problemOf(() => readSingleFileZip(archive, EXPECTED))).toBe('unsupported');
  });
});
