import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import ToastStack from './ToastStack.svelte';
import WithReader from '#lib/testing/WithReader.svelte';
import { mockApp } from '#lib/testing/tauri.ts';
import { addToast, removeToast } from './toast.svelte';
import type { Reader } from '#lib/context/index.ts';

function renderStack() {
  let reader!: Reader;
  render(WithReader, { component: ToastStack, onready: (r: Reader) => (reader = r) });
  return { reader, user: userEvent.setup() };
}

describe("a finished download's toast", () => {
  it('opens the manga', async () => {
    mockApp((cmd) => {
      if (cmd === 'list_offline_manga')
        return [{ slug: 'berserk', name: 'Berserk', path: '/downloads/berserk' }];
      if (cmd === 'list_manga_chapters')
        return [{ name: 'c1', pages: ['1.jpg'], archive: '/downloads/berserk/c1.cbz' }];
      if (cmd === 'read_manga_meta') throw new Error('no meta');
    });
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const { reader, user } = renderStack();
    addToast({ id: 't1', label: 'Berserk', current: 1, total: 1, phase: 'done', slug: 'berserk' });

    await user.click(await screen.findByRole('button', { name: 'Berserk' }));

    await vi.waitFor(() => expect(reader.chapters.map((c) => c.name)).toEqual(['c1']));
    expect(screen.queryByText('Berserk')).not.toBeInTheDocument();
  });

  it("doesn't while it still runs", async () => {
    renderStack();
    addToast({
      id: 't2',
      label: 'Berserk',
      current: 0,
      total: 1,
      phase: 'fetching',
      slug: 'berserk'
    });
    expect(await screen.findByText('Berserk')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Berserk' })).not.toBeInTheDocument();
    removeToast('t2');
  });
});
