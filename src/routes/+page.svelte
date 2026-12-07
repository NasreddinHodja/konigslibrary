<script lang="ts">
  import { fadeOut, fadeInAfter } from '#lib/ui/transitions.ts';
  import { droppedUpload, openUpload } from '#lib/sources/upload.ts';
  import { importFiles } from '#lib/sources/import.ts';
  import { openNativeManga } from '#lib/sources/index.ts';
  import { resolveKey } from '#lib/keyboard/keybindings.svelte.ts';
  import type { ViewerCommands } from '#lib/commands/index.ts';
  import { getReaderContext } from '#lib/context/index.ts';
  import { createPinchZoomController } from '#lib/utils/pinch-zoom-controller.svelte.ts';
  import ReaderScreen from '#lib/ui/ReaderScreen.svelte';
  import MangaDetail from '#lib/ui/MangaDetail.svelte';
  import UploadButton from '#lib/browsers/UploadButton.svelte';
  import MangaLibrary from '#lib/browsers/MangaLibrary.svelte';
  import KeyboardHelp from '#lib/keyboard/KeyboardHelp.svelte';
  import { isNative } from '#lib/utils/platform.ts';
  import { isLocalServer } from '#lib/utils/constants.ts';
  import { pushState } from '$app/navigation';
  import { page } from '$app/state';
  import AppShell from '#lib/ui/AppShell.svelte';
  import ToastStack from '#lib/ui/ToastStack.svelte';
  import UpdateDialog from '#lib/ui/UpdateDialog.svelte';
  import { showError } from '#lib/ui/toast.svelte.ts';
  import { cancelAllDownloads } from '#lib/sources/download.svelte.ts';
  import { describeOpenFileError } from '#lib/utils/errors.ts';
  import { fetchDownloadLinks, DEFAULT_DOWNLOAD_LINKS } from '#lib/utils/update.ts';
  import { onMount, untrack } from 'svelte';

  const reader = getReaderContext();

  const { state: manga, commands: registry } = reader;
  const native = isNative();
  const chapters = $derived(reader.chapters);

  let helpOpen = $state(false);
  let viewerCommands: ViewerCommands | null = $state(null);
  let readerEl: HTMLDivElement | undefined = $state();

  let downloads = $state(DEFAULT_DOWNLOAD_LINKS);

  onMount(async () => {
    if (!native && !isLocalServer) downloads = await fetchDownloadLinks();
  });

  let dragCount = $state(0);
  const isDragOver = $derived(dragCount > 0 && chapters.length === 0);

  const pz = createPinchZoomController(
    () => readerEl,
    () => manga.selectedChapter
  );

  const handleDrop = async (e: DragEvent) => {
    if (!e.dataTransfer) return;
    try {
      const upload = await droppedUpload(e.dataTransfer);
      if (!upload) return;
      if (!native) return await openUpload(reader, upload);
      // Native builds keep what is dropped, like what is picked.
      const path = await importFiles(upload.name, upload.files, reader.events).catch(() => null);
      if (!path) return;
      await openNativeManga(reader, path, upload.name);
    } catch (err) {
      showError(`Failed to open file: ${describeOpenFileError(err)}`);
    }
  };

  // Every back — browser, Android, the app's back buttons and the `b` key —
  // goes one layer up: overlay, reader, manga detail, library. While a manga
  // is open the current history entry is one pushed for it, so each of them
  // is `history.back()`, and popping that entry closes the topmost layer.

  /// Closes the topmost thing open.
  function back() {
    if (pz.overlayActive) pz.deactivateOverlay();
    else if (helpOpen) helpOpen = false;
    else if (manga.selectedChapter !== null) manga.selectedChapter = null;
    else if (chapters.length > 0) reader.clearManga();
  }

  // A boolean, so opening another manga while one is open doesn't push a
  // second history entry.
  const hasManga = $derived(chapters.length > 0);

  // A manga's entry with the manga gone (closed from the library tab, or
  // reached with forward) is popped, so the next back isn't a dead press.
  $effect(() => {
    if (!hasManga && page.state.kl === 'reader') history.back();
  });

  $effect(() => {
    if (!hasManga) return;

    // Already on the manga's entry when coming back to it from settings.
    // Untracked: SvelteKit's own popstate update of `page` would otherwise
    // re-run this effect, dropping the listener below before it fires.
    untrack(() => {
      if (page.state.kl !== 'reader') pushState('', { kl: 'reader' });
    });

    const onPopState = () => {
      back();
      if (chapters.length > 0) pushState('', { kl: 'reader' });
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  });

  $effect(() => {
    if (!native) return;
    const onNativeBack = (e: Event) => {
      if (!hasManga) return;
      e.preventDefault();
      history.back();
    };
    window.addEventListener('nativeback', onNativeBack);
    return () => window.removeEventListener('nativeback', onNativeBack);
  });

  // The Android download notification's "Cancel all".
  $effect(() => {
    if (!native) return;
    window.addEventListener('nativecanceldownloads', cancelAllDownloads);
    return () => window.removeEventListener('nativecanceldownloads', cancelAllDownloads);
  });

  const handleKey = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const tag = (event.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (chapters.length === 0) return;

    const action = resolveKey(event.key);
    if (!action) return;

    if (action === 'holdZoom') {
      viewerCommands?.holdZoom?.(true);
      return;
    }

    if (action === 'showHelp') {
      event.preventDefault();
      helpOpen = !helpOpen;
      return;
    }

    if (helpOpen) {
      if (action === 'close') {
        event.preventDefault();
        helpOpen = false;
      }
      return;
    }

    event.preventDefault();
    registry.execute(action, { reader, viewer: viewerCommands });
  };

  const handleKeyUp = (event: KeyboardEvent) => {
    if (resolveKey(event.key) === 'holdZoom') viewerCommands?.holdZoom?.(false);
  };

  const handleBlur = () => {
    viewerCommands?.holdZoom?.(false);
  };
</script>

<svelte:window onkeydown={handleKey} onkeyup={handleKeyUp} onblur={handleBlur} />

<svelte:document
  ondragenter={() => {
    dragCount++;
  }}
  ondragleave={() => {
    dragCount = Math.max(0, dragCount - 1);
  }}
  ondragover={(e) => e.preventDefault()}
  ondrop={(e) => {
    e.preventDefault();
    dragCount = 0;
    handleDrop(e);
  }}
/>

<UpdateDialog />
<ToastStack />

{#if helpOpen}
  <KeyboardHelp onclose={() => (helpOpen = false)} />
{/if}

{#if chapters.length > 0 && manga.selectedChapter !== null}
  <ReaderScreen bind:el={readerEl} bind:viewerCommands {pz} />
{:else if native || isLocalServer}
  <!-- AppShell mounted once here so the nav rail/tab bar is persistent chrome that never
       fades — only the content below (library vs detail) crossfades between the two. -->
  <AppShell active="library" {isDragOver}>
    {#if chapters.length === 0}
      <div
        class="flex h-dvh w-full flex-col md:pl-24"
        style="padding-top: var(--safe-top)"
        out:fadeOut
        in:fadeInAfter
      >
        <!-- The library scrolls inside its own tab pages (ListPanel's fill
             layout), so this only gives it the height left under the status
             bar. Same column as the manga detail page. -->
        <div class="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col md:px-4">
          <!-- The library fills the screen; the app's title lives in Settings. -->
          <MangaLibrary />
        </div>
      </div>
    {:else}
      <div class="md:pl-24" out:fadeOut in:fadeInAfter>
        <MangaDetail />
      </div>
    {/if}
  </AppShell>
{:else if chapters.length === 0}
  <div class="flex h-dvh w-full flex-col items-center" out:fadeOut in:fadeInAfter>
    <!-- In a panel, as everything over the texture is: bare, the ink is lost in it. -->
    <a
      href="/about"
      class="hit fixed z-10 panel px-2 text-ink hover:text-hi hover:underline"
      style="top: calc(1rem + var(--safe-top)); right: calc(1rem + var(--safe-right))"
    >
      how to use
    </a>

    <div
      class="mx-auto flex w-full max-w-lg flex-1 flex-col items-center justify-center gap-8 px-3 py-12"
      style="padding-top: var(--safe-top); padding-bottom: var(--safe-bottom)"
    >
      <div class="flex w-full flex-col items-center gap-6">
        <h1 class="panel px-3 text-4xl">KONIGSLIBRARY</h1>
        <UploadButton {isDragOver} />
      </div>

      <div class="flex w-full flex-col gap-3 panel p-3">
        <h2 class="underline">run locally</h2>
        <p class="text-dim">Serve manga from your PC to any device on your network.</p>
        <div class="flex flex-wrap gap-3">
          {#each [['Windows', downloads.windows], ['Linux', downloads.linux], ['Android', downloads.android]] as [name, href] (name)}
            <a
              {href}
              class="hit relative flex h-8 items-center border border-ink px-3 text-ink hover:bg-ink hover:text-bg pointer-coarse:h-10"
            >
              {name}
            </a>
          {/each}
        </div>
      </div>
    </div>
  </div>
{:else}
  <div out:fadeOut in:fadeInAfter>
    <MangaDetail />
  </div>
{/if}
