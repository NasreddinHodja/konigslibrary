<script lang="ts">
  import Icon from './Icon.svelte';
  import { fly } from 'svelte/transition';
  import Spinner from './Spinner.svelte';
  import {
    getToasts,
    removeToast,
    areDownloadsFolded,
    showError,
    type Toast
  } from '#lib/ui/toast.svelte.ts';
  import {
    downloadProgress,
    activeDownloads,
    cancelAllDownloads
  } from '#lib/sources/download.svelte.ts';
  import {
    ANIM_DURATION,
    ANIM_EXIT_DURATION,
    ANIM_EASE,
    ANIM_EASE_IN
  } from '#lib/utils/constants.ts';
  import { getReaderContext } from '#lib/context/index.ts';
  import { openDownloaded } from '#lib/sources/open-downloaded.ts';
  import { describeOpenFileError } from '#lib/utils/errors.ts';

  const reader = getReaderContext();

  /// A finished download's toast opens its manga, and goes.
  async function open(slug: string, dismiss: () => void) {
    dismiss();
    try {
      await openDownloaded(reader, slug);
    } catch (err) {
      showError(describeOpenFileError(err));
    }
  }

  const FOLDED_ID = 'download-group';

  const toasts = $derived(getToasts());
  const downloads = $derived(toasts.filter((t) => t.group === 'download'));
  const running = $derived(downloads.filter((t) => t.phase === 'fetching'));

  const folded = $derived(areDownloadsFolded());
  /// The toasts as shown: while folded, every download toast is one toast in
  /// the first one's place, for all manga downloading or queued, adding up
  /// every running download's chapter counts, dismissed toasts' too. Its
  /// cancel stops every download; close hides all it holds.
  const shown: { toast: Toast; dismiss: () => void }[] = $derived.by(() => {
    const each = (t: Toast) => ({ toast: t, dismiss: () => removeToast(t.id) });
    if (!folded || downloads.length === 0) return toasts.map(each);

    const active = [...activeDownloads.values()];
    const failed = downloads.filter((t) => t.phase === 'error').length;
    const summary: Toast =
      running.length > 0
        ? {
            id: FOLDED_ID,
            label: `Downloading ${downloadProgress.size} manga`,
            current: active.reduce((n, d) => n + d.current, 0),
            total: active.reduce((n, d) => n + d.total, 0),
            phase: 'fetching',
            cancel: cancelAllDownloads
          }
        : {
            id: FOLDED_ID,
            label: 'Downloads finished',
            current: 0,
            total: 0,
            phase: failed ? 'error' : 'done',
            errorMessage: `${failed} failed`
          };
    const dismissAll = () => downloads.forEach((t) => removeToast(t.id));
    return toasts.flatMap((t) =>
      t === downloads[0]
        ? [{ toast: summary, dismiss: dismissAll }]
        : t.group === 'download'
          ? []
          : [each(t)]
    );
  });
  /// Progress as the font's blocks: █ done, ░ to go.
  function bar(done: number, total: number, width = 12) {
    const n = total ? Math.round((Math.min(done, total) / total) * width) : 0;
    return '█'.repeat(n) + '░'.repeat(width - n);
  }

  /// The VGA font's cell width, in pixels: a bar line holds its width over
  /// this many blocks.
  const CHAR_WIDTH = 9;
  /// Each download toast's bar line, in pixels, so the bar fills it; 12
  /// blocks until it's measured.
  const barWidths: Record<string, number> = $state({});
  function blocks(id: string) {
    const w = barWidths[id];
    return w ? Math.max(1, Math.floor(w / CHAR_WIDTH)) : 12;
  }
</script>

<!-- Always rendered: transitions are local, so toasts inside an {#if} on the
     list would skip their fly when the first appears or the last goes. -->
<div
  class="fixed right-4 z-50 flex flex-col gap-2"
  style="bottom: calc(1rem + var(--safe-bottom, 0px))"
>
  {#each shown as { toast, dismiss } (toast.id)}
    <div
      class="flex max-w-[min(24rem,calc(100vw-2rem))] min-w-72 items-start gap-3 panel px-3 py-2"
      in:fly={{
        x: 100,
        duration: ANIM_DURATION,
        easing: ANIM_EASE,
        // The folded toast comes in once the ones it replaces are out.
        delay: toast.id === FOLDED_ID ? ANIM_EXIT_DURATION : 0
      }}
      out:fly={{ x: 100, duration: ANIM_EXIT_DURATION, easing: ANIM_EASE_IN }}
    >
      <!-- Every toast has the mark's slot, so labels line up down the stack. -->
      <span class="flex size-6 shrink-0 items-center justify-center text-ink">
        {#if toast.phase === 'done'}<Icon
            name="check"
          />{:else if toast.phase === 'error'}►{:else}<Spinner />{/if}
      </span>

      <div class="flex min-w-0 flex-1 flex-col gap-1">
        {#if toast.slug && toast.phase === 'done'}
          {@const slug = toast.slug}
          <button
            class="hit relative cursor-pointer self-start text-left wrap-break-word text-ink hover:text-hi hover:underline"
            onclick={() => open(slug, dismiss)}
          >
            {toast.label}
          </button>
        {:else}
          <span class="wrap-break-word">{toast.label}</span>
        {/if}
        <div>
          {#if toast.phase === 'fetching' && (toast.id === FOLDED_ID || toast.group === 'download')}
            <!-- The bar across the whole line, the count under it. -->
            <div
              class="overflow-hidden whitespace-nowrap text-ink"
              bind:clientWidth={barWidths[toast.id]}
            >
              {bar(toast.current, toast.total, blocks(toast.id))}
            </div>
            <span class="text-dim tabular-nums">{toast.current} / {toast.total} chapters</span>
          {:else if toast.phase === 'fetching'}
            <span class="text-dim tabular-nums">{toast.current} / {toast.total}</span>
          {:else if toast.phase === 'deleting'}
            <span class="text-dim tabular-nums">Deleting… {toast.current} / {toast.total}</span>
          {:else if toast.phase === 'packaging'}
            <span class="text-dim">Zipping…</span>
          {:else if toast.phase === 'done'}
            <span class="text-dim">Done</span>
          {:else if toast.phase === 'error'}
            <span class="break-all text-dim">{toast.errorMessage ?? 'Failed'}</span>
          {/if}
        </div>
        <!-- A line of its own: beside the progress it pushed the count onto two. -->
        {#if toast.cancel}
          <button
            class="hit relative cursor-pointer self-start text-ink hover:text-hi hover:underline"
            onclick={() => {
              toast.cancel?.();
              dismiss();
            }}
          >
            cancel
          </button>
        {/if}
      </div>

      <!-- A column of its own, so every line, the bar's too, stops short of
           it. Hides the toast; whatever it reports carries on. -->
      <button
        class="hit relative flex shrink-0 cursor-pointer items-center justify-center text-ink hover:text-hi"
        onclick={dismiss}
        aria-label="Dismiss"
      >
        <Icon name="close" size={15} />
      </button>
    </div>
  {/each}
</div>
