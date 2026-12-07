<script lang="ts">
  import { fadeOut } from '#lib/ui/transitions.ts';

  let { onclick }: { onclick: () => void } = $props();
</script>

<button class="fixed inset-0 z-40 checker" aria-label="Close" {onclick} out:fadeOut></button>
