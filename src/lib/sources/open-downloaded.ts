import type { Reader } from '#lib/context/types.ts';
import { listOfflineManga } from './native-library';
import { openNativeManga } from './native';

/// Opens a finished download's page, at its top, over whatever is open: what
/// its notification and its toast do. Deleted since, it's the library instead.
export async function openDownloaded(
  reader: Pick<Reader, 'setSource' | 'clearManga'>,
  slug: string
): Promise<void> {
  const copy = (await listOfflineManga()).find((d) => d.slug === slug);
  if (!copy) return reader.clearManga();
  await openNativeManga(reader, copy.path, copy.name);
  window.scrollTo(0, 0);
}
