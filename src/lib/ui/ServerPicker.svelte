<script lang="ts">
  import Button from '#lib/ui/Button.svelte';
  import Icon from '#lib/ui/Icon.svelte';
  import Modal from '#lib/ui/Modal.svelte';
  import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
  import { goto } from '$app/navigation';
  import { showSuccess } from '#lib/ui/toast.svelte.ts';
  import { errorMessage } from '#lib/utils/errors.ts';
  import {
    forgetServer,
    getServers,
    getServerUrl,
    saveServer,
    type SavedServer
  } from '#lib/utils/constants.ts';
  import {
    isProbeable,
    parseServerUrl,
    probeServer,
    validateAndConnect
  } from '#lib/sources/server-connect.ts';

  // The connected server, and a switcher over the ones connected to before:
  // pick one to connect, or add or edit one in a form over it.

  /// The connected server's URL; empty once it's forgotten.
  let { url = $bindable() }: { url: string } = $props();

  const FIELD = 'h-8 w-full border border-ink bg-bg px-2 placeholder:text-dim pointer-coarse:h-10';

  let servers = $state(getServers());
  const current = $derived(servers.find((s) => s.url === url) ?? null);

  const host = (address: string) => (URL.canParse(address) ? new URL(address).host : address);
  const label = (s: SavedServer) => s.name || host(s.url);

  function refresh() {
    servers = getServers();
    url = getServerUrl();
  }

  let switcherOpen = $state(false);

  let connecting: string | null = $state(null);
  let rowError: { url: string; text: string } | null = $state(null);

  async function connect(s: SavedServer) {
    if (s.url === url || connecting) return;
    connecting = s.url;
    rowError = null;
    // The try takes at least a moment, so a fast answer doesn't blink the row.
    const floor = new Promise((r) => setTimeout(r, 600));
    try {
      const [{ loginNeeded }] = await Promise.all([validateAndConnect(s.url), floor]);
      refresh();
      switcherOpen = false;
      showSuccess('Connected to server');
      goto(loginNeeded ? '/login' : '/');
    } catch (e) {
      await floor;
      rowError = { url: s.url, text: errorMessage(e, 'Could not reach server') };
    } finally {
      connecting = null;
    }
  }

  // --- the add / edit form ---

  /// The server being edited, or 'new'.
  let editing: SavedServer | 'new' | null = $state(null);
  let formName = $state('');
  let formUrl = $state('');
  let probeStatus: 'idle' | 'checking' | 'ok' | 'error' = $state('idle');
  let formError: string | null = $state(null);
  let confirmingForget: SavedServer | null = $state(null);

  const formParsed = $derived(parseServerUrl(formUrl));

  function openForm(s: SavedServer | 'new') {
    editing = s;
    formName = s === 'new' ? '' : s.name;
    formUrl = s === 'new' ? '' : s.url;
    // The form shows over the switcher, which comes back once it closes.
    switcherOpen = true;
  }

  $effect(() => {
    const address = formParsed;
    formError = null;
    if (!address) {
      probeStatus = 'idle';
      return;
    }
    probeStatus = 'checking';
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      if (!isProbeable(address)) {
        probeStatus = 'error';
        return;
      }
      probeServer(address, ctrl.signal).then(
        () => (probeStatus = 'ok'),
        (e) => {
          if (ctrl.signal.aborted) return;
          probeStatus = 'error';
          formError = errorMessage(e, 'Could not reach server');
        }
      );
    }, 450);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  });

  /// Saves the form; returns the server as saved.
  function save(): SavedServer | null {
    if (!formParsed || !editing) return null;
    const saved = { url: formParsed, name: formName.trim() };
    saveServer(saved.url, saved.name, editing === 'new' ? undefined : editing.url);
    editing = null;
    refresh();
    return saved;
  }

  function saveAndConnect() {
    const s = save();
    if (s) connect(s);
  }

  function handleFormKey(e: KeyboardEvent) {
    if (e.key !== 'Enter') return;
    if (probeStatus === 'ok' && !(editing !== 'new' && editing?.url === url)) saveAndConnect();
    else save();
  }

  function forget(s: SavedServer) {
    forgetServer(s.url);
    confirmingForget = null;
    editing = null;
    if (rowError?.url === s.url) rowError = null;
    refresh();
  }
</script>

<div class="flex flex-wrap items-center gap-3">
  <div class="flex min-w-0 flex-1 flex-col">
    {#if current}
      <span class="truncate">{label(current)}</span>
      <span class="truncate text-dim">{current.url}</span>
    {:else}
      <span class="text-dim">Not connected to a server</span>
    {/if}
  </div>
  <Button onclick={() => (servers.length ? (switcherOpen = true) : openForm('new'))}>
    {current ? 'switch…' : 'connect…'}
  </Button>
</div>

{#if switcherOpen && !editing && !confirmingForget}
  <Modal
    label="Servers"
    onclose={() => (switcherOpen = false)}
    class="flex max-w-md flex-col gap-3 p-4"
  >
    <h2 class="underline">servers</h2>
    <!-- Scrolls on its own, so the buttons below stay put. -->
    <ul class="flex max-h-[60vh] flex-col gap-2 overflow-y-auto overscroll-contain">
      {#each servers as s (s.url)}
        {@const on = s.url === url}
        <li class="flex items-stretch border border-ink {on ? 'bg-ink text-bg' : 'text-ink'}">
          <button
            class="flex min-w-0 flex-1 cursor-pointer flex-col items-start p-2 text-left {on
              ? ''
              : 'hover:bg-ink3 hover:text-hi'}"
            onclick={() => connect(s)}
            aria-current={on}
          >
            <span class="max-w-full truncate">{label(s)}</span>
            <span class="max-w-full truncate {on ? '' : 'text-dim'}">
              {#if connecting === s.url}connecting…
              {:else if rowError?.url === s.url}► {rowError.text}
              {:else if on}connected
              {:else}{s.url}{/if}
            </span>
          </button>
          <button
            class="cursor-pointer border-l px-3 {on
              ? 'border-bg hover:bg-hi'
              : 'border-ink hover:bg-ink3 hover:text-hi'}"
            onclick={() => openForm(s)}
            aria-label="Edit {label(s)}"
          >
            edit
          </button>
        </li>
      {/each}
    </ul>
    <button
      class="flex cursor-pointer items-center justify-center border border-dashed border-ink p-2 text-ink hover:bg-ink3 hover:text-hi"
      onclick={() => openForm('new')}
    >
      + add server
    </button>
    <div class="flex justify-end">
      <Button onclick={() => (switcherOpen = false)}>close</Button>
    </div>
  </Modal>
{/if}

{#if editing && !confirmingForget}
  {@const target = editing}
  {@const isCurrent = target !== 'new' && target.url === url}
  <Modal
    label={target === 'new' ? 'Add server' : 'Edit server'}
    onclose={() => (editing = null)}
    class="flex max-w-md flex-col gap-3 p-4"
  >
    <h2 class="underline">{target === 'new' ? 'add server' : 'edit server'}</h2>
    <label class="flex flex-col gap-1">
      <span class="text-dim">server url</span>
      <input
        type="text"
        bind:value={formUrl}
        placeholder="https://library.example.com"
        onkeydown={handleFormKey}
        aria-label="Server URL"
        aria-invalid={probeStatus === 'error'}
        class="{FIELD} {probeStatus === 'error' ? 'border-dashed' : ''}"
      />
    </label>
    <label class="flex flex-col gap-1">
      <span class="text-dim">name (optional)</span>
      <input
        type="text"
        bind:value={formName}
        placeholder={formParsed ? host(formParsed) : 'home'}
        onkeydown={handleFormKey}
        aria-label="Name"
        class={FIELD}
      />
    </label>
    <!-- In words too, not only the field's border. -->
    <span role="status" class="min-h-6 {formError ? 'text-ink' : 'text-dim'}">
      {#if formError}► <span>{formError}</span>{:else if probeStatus === 'ok'}Server found{/if}
    </span>
    <div class="flex flex-wrap items-center gap-3">
      {#if target !== 'new'}
        <Button variant="text" onclick={() => (confirmingForget = target)}>
          <Icon name="delete" size={12} /> remove
        </Button>
      {/if}
      <span class="flex-1"></span>
      <Button onclick={() => (editing = null)}>cancel</Button>
      {#if target === 'new'}
        <Button variant="primary" onclick={saveAndConnect} disabled={probeStatus !== 'ok'}>
          add & connect
        </Button>
      {:else if isCurrent}
        <Button variant="primary" onclick={save} disabled={!formParsed}>save</Button>
      {:else}
        <Button onclick={save} disabled={!formParsed}>save</Button>
        <Button variant="primary" onclick={saveAndConnect} disabled={probeStatus !== 'ok'}>
          save & connect
        </Button>
      {/if}
    </div>
  </Modal>
{/if}

{#if confirmingForget}
  {@const target = confirmingForget}
  <ConfirmDialog
    message={target.url === url
      ? `Remove ${label(target)}? Its login on this device goes too, and the app is left with no server.`
      : `Remove ${label(target)}? Its login on this device goes too.`}
    confirmLabel="remove"
    onconfirm={() => forget(target)}
    oncancel={() => (confirmingForget = null)}
  />
{/if}
