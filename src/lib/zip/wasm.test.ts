import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  indexZip,
  extractEntry,
  pageEntries,
  chapterEntries,
  sortChapters,
  initParser
} from './index';
import { max_chapters } from './wasm/klwasm.js';
import { MAX_CHAPTERS } from '#lib/utils/constants.ts';

// Exercises the browser parser end to end: the same wasm module the reader
// loads, driven through the same byte-range plumbing. The Rust unit tests in
// crates/klparse cover the parsing rules themselves; this covers the binding
// layer — that the JS↔wasm boundary passes offsets, sizes and byte arrays
// across correctly, which is where a `--target web` build breaks silently.
const fixture = () => {
  const path = fileURLToPath(new URL('./__fixtures__/sample.cbz', import.meta.url));
  return new File([readFileSync(path)], 'sample.cbz');
};

beforeAll(async () => {
  // The generated loader would `fetch` the .wasm relative to itself, which node
  // cannot do for a file: URL, so hand it the bytes directly.
  const wasm = fileURLToPath(new URL('./wasm/klwasm_bg.wasm', import.meta.url));
  await initParser(readFileSync(wasm));
});

describe('wasm zip parser', () => {
  it('indexes a real deflated archive', async () => {
    const entries = await indexZip(fixture());

    // The explicit "Sample/" directory record must not appear as an entry.
    expect(entries.some((e) => e.name.endsWith('/'))).toBe(false);
    expect(entries.map((e) => e.name)).toContain('Sample/ch01/page1.png');
    // Deflated, and actually smaller than the original.
    const page = entries.find((e) => e.name === 'Sample/ch01/page1.png')!;
    expect(page.compressionMethod).toBe(8);
    expect(page.compressedSize).toBeLessThan(page.uncompressedSize);
  });

  it('extracts and inflates an entry, verifying its CRC', async () => {
    const file = fixture();
    const entries = await indexZip(file);
    const entry = entries.find((e) => e.name === 'Sample/ch02/page2.png')!;

    const blob = await extractEntry(file, entry);
    const text = new TextDecoder().decode(await blob.arrayBuffer());
    expect(text).toBe('ch02-page2'.repeat(30));
    expect(blob.size).toBe(entry.uncompressedSize);
  });

  it('rejects an entry whose CRC does not match', async () => {
    const file = fixture();
    const entries = await indexZip(file);
    const entry = { ...entries[0], crc32: entries[0].crc32 ^ 0xffff };

    await expect(extractEntry(file, entry)).rejects.toThrow(/CRC32 mismatch/);
  });

  it('rejects an oversized entry before reading anything', async () => {
    const file = fixture();
    const entries = await indexZip(file);
    const entry = { ...entries[0], uncompressedSize: 65 * 1024 * 1024 };

    await expect(extractEntry(file, entry)).rejects.toThrow(/exceeds limit/);
  });

  it('rejects a file that is not a zip', async () => {
    const notAZip = new File([new TextEncoder().encode('nope')], 'fake.cbz');
    await expect(indexZip(notAZip)).rejects.toThrow('Not a valid ZIP file');
    // describeOpenFileError picks the user's message by this code.
    await expect(indexZip(notAZip)).rejects.toMatchObject({ name: 'not-a-zip' });
  });

  it('lists only image entries as pages, ordered numerically', async () => {
    const pages = (await pageEntries(fixture())).map((e) => e.name);

    // ch01 also holds ComicInfo.xml and notes.txt, which are not pages.
    expect(pages.every((n) => n.endsWith('.png'))).toBe(true);
    expect(pages.filter((n) => n.startsWith('Sample/ch01/'))).toEqual([
      'Sample/ch01/page1.png',
      'Sample/ch01/page2.png',
      'Sample/ch01/page10.png'
    ]);
  });

  it('reads pages and the ComicInfo number of a chapter', async () => {
    const { pages, number } = await chapterEntries(fixture());
    expect(pages.map((e) => e.name)).toEqual((await pageEntries(fixture())).map((e) => e.name));
    // The fixture's ComicInfo.xml has no <Volume> or <Number>.
    expect(number).toEqual({});
  });

  it('sorts chapters the way the server does', async () => {
    expect(
      await sortChapters([
        { name: 'ch10' },
        { name: 'Extras' },
        { name: 'a', chapter: 5 },
        { name: 'ch2' }
      ])
    ).toEqual(['ch2', 'a', 'ch10', 'Extras']);
  });
});

it('checks the same chapter limit as the native readers', () => {
  expect(MAX_CHAPTERS).toBe(max_chapters());
});
