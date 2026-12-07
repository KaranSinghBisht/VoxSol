import { describe, expect, it } from 'vitest';
import { readSingleFileZip, ZipError, type ZipProblem } from '../server/zip';
import { SDN_CUT } from './sdn-fixture';
import { buildZip, concat } from './zip-builder';

const XML = new TextEncoder().encode(SDN_CUT);
const LIMIT = 1024 * 1024;

function problemOf(run: () => unknown): ZipProblem | null {
  try {
    run();
    return null;
  } catch (error) {
    if (error instanceof ZipError) return error.problem;
    throw error;
  }
}

describe('readSingleFileZip', () => {
  it('returns the one deflated file, byte for byte', () => {
    const file = readSingleFileZip(buildZip([{ name: 'SDN.XML', content: XML }]), LIMIT);
    expect(file.name).toBe('SDN.XML');
    expect(file.bytes).toEqual(XML);
  });

  it('returns a stored (uncompressed) file too', () => {
    const archive = buildZip([{ name: 'SDN.XML', content: XML, method: 0 }]);
    expect(readSingleFileZip(archive, LIMIT).bytes).toEqual(XML);
  });

  it.each([
    ['half the archive', 0.5],
    ['all but the last byte', -1],
  ])('refuses a download cut to %s', (_label, cut) => {
    const archive = buildZip([{ name: 'SDN.XML', content: XML }]);
    const end = cut < 0 ? archive.byteLength + cut : Math.floor(archive.byteLength * cut);
    expect(problemOf(() => readSingleFileZip(archive.subarray(0, end), LIMIT))).toBe('not_zip');
  });

  it('refuses an archive whose data was damaged', () => {
    const archive = buildZip([{ name: 'SDN.XML', content: XML, method: 0 }]);
    const damaged = archive.slice();
    damaged[200] = (damaged[200] ?? 0) ^ 0xff;
    expect(problemOf(() => readSingleFileZip(damaged, LIMIT))).toBe('corrupt');
  });

  it('refuses an archive with a chunk missing from the middle', () => {
    const archive = buildZip([{ name: 'SDN.XML', content: XML }]);
    const spliced = concat([archive.subarray(0, 100), archive.subarray(400)]);
    expect(problemOf(() => readSingleFileZip(spliced, LIMIT))).toBe('corrupt');
  });

  it('refuses a file larger than allowed before inflating it', () => {
    const archive = buildZip([{ name: 'SDN.XML', content: XML }]);
    expect(problemOf(() => readSingleFileZip(archive, XML.byteLength - 1))).toBe('too_large');
  });

  it('stops inflating at the limit when the header understates the size', () => {
    const archive = buildZip([{ name: 'SDN.XML', content: XML }]);
    const central = archive.byteLength - 22 - (46 + 'SDN.XML'.length);
    new DataView(archive.buffer).setUint32(central + 24, 100, true);
    expect(problemOf(() => readSingleFileZip(archive, 1_000))).toBe('too_large');
  });

  it('refuses an archive holding two files', () => {
    const archive = buildZip([
      { name: 'SDN.XML', content: XML },
      { name: 'README.TXT', content: new TextEncoder().encode('hello') },
    ]);
    expect(problemOf(() => readSingleFileZip(archive, LIMIT))).toBe('not_single_file');
  });

  it('refuses something that is not a ZIP at all', () => {
    expect(problemOf(() => readSingleFileZip(XML, LIMIT))).toBe('not_zip');
    expect(problemOf(() => readSingleFileZip(new Uint8Array(0), LIMIT))).toBe('not_zip');
  });

  it('refuses a compression method other than deflate', () => {
    const archive = buildZip([{ name: 'SDN.XML', content: XML, method: 0 }]);
    const view = new DataView(archive.buffer);
    const central = archive.byteLength - 22 - (46 + 'SDN.XML'.length);
    view.setUint16(central + 10, 12, true); // bzip2
    expect(problemOf(() => readSingleFileZip(archive, LIMIT))).toBe('unsupported');
  });
});
