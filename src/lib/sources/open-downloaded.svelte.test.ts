import { describe, it, expect, vi, afterEach } from 'vitest';
import { createReader, type Reader } from '#lib/context/index.ts';
import { FakeProvider } from '#lib/testing/reader.ts';
import { mockApp } from '#lib/testing/tauri.ts';
import { openDownloaded } from './open-downloaded';

// The reader runs an effect (saving progress), so it lives in an effect root.
let destroy: (() => void) | undefined;
afterEach(() => destroy?.());

/// A reader with another manga open, in its reader.
async function reading(): Promise<Reader> {
  let r!: Reader;
  destroy = $effect.root(() => {
    r = createReader();
  });
  await r.setSource(new FakeProvider([{ name: 'v1', pageCount: 3 }], 'vagabond', null));
  r.state.selectedChapter = 'v1';
  return r;
}

/// The app with Berserk downloaded, two chapters.
function downloaded() {
  mockApp((cmd, args) => {
    if (cmd === 'list_offline_manga')
      return [{ slug: 'berserk', name: 'Berserk', path: '/downloads/berserk' }];
    if (cmd === 'list_manga_chapters' && (args as { path: string }).path === '/downloads/berserk')
      return [
        { name: 'c1', pages: ['1.jpg'], archive: '/downloads/berserk/c1.cbz' },
        { name: 'c2', pages: ['1.jpg', '2.jpg'], archive: '/downloads/berserk/c2.cbz' }
      ];
    if (cmd === 'read_manga_meta') throw new Error('no meta');
  });
}

describe('opening a finished download', () => {
  it("closes what's open for the downloaded copy's page, at its top", async () => {
    downloaded();
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const r = await reading();
    await openDownloaded(r, 'berserk');
    expect(r.chapters.map((c) => c.name)).toEqual(['c1', 'c2']);
    expect(r.state.selectedChapter).toBeNull();
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
  });

  it('goes to the library when it has been deleted since', async () => {
    downloaded();
    const r = await reading();
    await openDownloaded(r, 'vinland');
    expect(r.chapters).toEqual([]);
  });
});
