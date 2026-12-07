<script lang="ts">
  import { fadeOut, fadeInAfter } from '#lib/ui/transitions.ts';
  import type { ViewerCommands } from '#lib/commands/index.ts';
  import type { PinchZoomController } from '#lib/utils/pinch-zoom-controller.svelte.ts';
  import { getReaderContext } from '#lib/context/index.ts';
  import { useChapter } from '#lib/chapter-loader/index.ts';
  import { isNative } from '#lib/utils/platform.ts';
  import { nativeBridge } from '#lib/utils/bridge.ts';
  import { readerActive } from '#lib/ui/reader-active.svelte.ts';
  import ReaderHud from '#lib/ui/ReaderHud.svelte';
  import ReaderTutorial from '#lib/ui/ReaderTutorial.svelte';
  import PinchZoomOverlay from '#lib/viewers/PinchZoomOverlay.svelte';

  let {
    el = $bindable<HTMLDivElement | undefined>(undefined),
    viewerCommands = $bindable<ViewerCommands | null>(null),
    pz
  }: {
    el?: HTMLDivElement;
    viewerCommands?: ViewerCommands | null;
    pz: PinchZoomController;
  } = $props();

  const reader = getReaderContext();
  const { state: manga } = reader;
  const native = isNative();

  const activeViewer = $derived(reader.viewers.resolve(manga));
  // Owned here rather than by each viewer, so switching modes keeps the
  // loaded pages and the HUD's page picker reads the same ones.
  const chapter = useChapter(reader);

  const TUTORIAL_PAGETURN_KEY = 'kl:tutorial:pageTurn';
  const TUTORIAL_SCROLL_KEY = 'kl:tutorial:scroll';
  let tutorialVisible = $state(false);

  function maybeShowTutorial(scrollMode: boolean) {
    const key = scrollMode ? TUTORIAL_SCROLL_KEY : TUTORIAL_PAGETURN_KEY;
    if (!localStorage.getItem(key)) {
      tutorialVisible = true;
      localStorage.setItem(key, '1');
    }
  }

  let hudVisible = $state(false);
  let hudTimer: ReturnType<typeof setTimeout> | undefined;

  function showHud() {
    hudVisible = true;
    clearTimeout(hudTimer);
    hudTimer = setTimeout(() => {
      hudVisible = false;
    }, 3000);
  }

  $effect(() => () => clearTimeout(hudTimer));

  function hideHud() {
    hudVisible = false;
    clearTimeout(hudTimer);
  }

  function toggleHud() {
    if (hudVisible) hideHud();
    else showHud();
  }

  // Show HUD on mount (component only mounts when a chapter opens)
  showHud();

  // Each mode's tutorial shows the first time that mode is used.
  $effect(() => maybeShowTutorial(manga.scrollMode));

  $effect(() => {
    readerActive.value = true;
    return () => {
      readerActive.value = false;
    };
  });

  $effect(() => {
    if (!native) return;
    nativeBridge()?.setImmersive(!hudVisible);
  });

  // Immersive mode belongs to the reader only: leaving it always brings the
  // system bars back for the library and detail pages.
  $effect(() => {
    if (!native) return;
    return () => nativeBridge()?.setImmersive(false);
  });

  $effect(() => {
    if (!('wakeLock' in navigator)) return;

    let sentinel: WakeLockSentinel | null = null;
    let disposed = false;

    const acquire = async () => {
      try {
        const s = await navigator.wakeLock.request('screen');
        // The reader may have closed while the request was pending.
        if (disposed) s.release();
        else sentinel = s;
      } catch {
        /* not supported */
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') acquire();
    };

    acquire();
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibility);
      sentinel?.release();
    };
  });
</script>

<div
  bind:this={el}
  class="flex h-dvh bg-bg select-none"
  role="presentation"
  out:fadeOut
  in:fadeInAfter
>
  <!-- Switching mode crossfades the viewers: both sit in the one grid cell
       while the old fades out and the new fades in after it. -->
  <div class="grid min-w-0 flex-1 grid-cols-1 grid-rows-1">
    {#key activeViewer}
      <div class="col-start-1 row-start-1 flex min-h-0 min-w-0" in:fadeInAfter out:fadeOut>
        {#if activeViewer}
          <activeViewer.component {chapter} bind:commands={viewerCommands} ontap={toggleHud} />
        {/if}
      </div>
    {/key}
  </div>

  <ReaderHud
    visible={hudVisible}
    pageUrls={chapter.pageUrls}
    onback={() => {
      hideHud();
      history.back();
    }}
  />

  {#if tutorialVisible}
    <ReaderTutorial ondismiss={() => (tutorialVisible = false)} />
  {/if}

  <PinchZoomOverlay {pz} />
</div>
