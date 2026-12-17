import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import ServerPicker from './ServerPicker.svelte';
import { fakeServer, json } from '#lib/testing/server.ts';
import { getToasts } from '#lib/ui/toast.svelte.ts';

const nav = vi.hoisted(() => ({ goto: vi.fn() }));
vi.mock('$app/navigation', () => ({ goto: nav.goto }));

const HOME = 'http://192.168.1.5:3000';
const WORK = 'https://library.example.com';

/// Remembered servers, the first one connected, as the app leaves them.
function remember(servers: { url: string; name: string; token?: string }[], token = 'home-tok') {
  localStorage.setItem('kl:servers', JSON.stringify(servers));
  localStorage.setItem('kl:serverUrl', servers[0].url);
  localStorage.setItem('kl:serverToken', token);
}

/// Servers that are set up; `down` ones can't be reached.
const servers = (...down: string[]) =>
  fakeServer((url) => {
    if (down.includes(url.origin)) return new Response('', { status: 502 });
    if (url.pathname === '/api/auth/setup') return json({ needed: false });
  });

const renderPicker = () =>
  render(ServerPicker, { url: localStorage.getItem('kl:serverUrl') ?? '' });

const switcher = () => screen.getByRole('dialog', { name: 'Servers' });
const form = (name = 'Add server') => screen.getByRole('dialog', { name });
const row = (name: RegExp) => within(switcher()).getByRole('button', { name });

describe('the connected server', () => {
  it('is shown by its name and address', () => {
    remember([{ url: HOME, name: 'home' }]);
    renderPicker();
    expect(screen.getByText('home')).toBeInTheDocument();
    expect(screen.getByText(HOME)).toBeInTheDocument();
  });

  it('is shown by its host when unnamed', () => {
    remember([{ url: HOME, name: '' }]);
    renderPicker();
    expect(screen.getByText('192.168.1.5:3000')).toBeInTheDocument();
  });

  it('is listed when it was connected to before servers were remembered', async () => {
    const user = userEvent.setup();
    localStorage.setItem('kl:serverUrl', HOME);
    renderPicker();
    await user.click(screen.getByRole('button', { name: 'switch…' }));
    expect(row(/^192\.168\.1\.5:3000/)).toHaveAttribute('aria-current', 'true');
  });
});

describe('switching', () => {
  it('lists the remembered servers, the connected one marked', async () => {
    const user = userEvent.setup();
    remember([
      { url: HOME, name: 'home' },
      { url: WORK, name: '' }
    ]);
    renderPicker();
    await user.click(screen.getByRole('button', { name: 'switch…' }));
    expect(row(/^home/)).toHaveAttribute('aria-current', 'true');
    expect(row(/^home/)).toHaveTextContent('connected');
    expect(row(/^library\.example\.com/)).toHaveAttribute('aria-current', 'false');
  });

  it("connects to another, and its login comes back while the old one's waits", async () => {
    const user = userEvent.setup();
    remember([
      { url: HOME, name: 'home' },
      { url: WORK, name: 'work', token: 'work-tok' }
    ]);
    servers();
    renderPicker();
    await user.click(screen.getByRole('button', { name: 'switch…' }));
    await user.click(row(/^work/));
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/'));
    expect(localStorage.getItem('kl:serverUrl')).toBe(WORK);
    expect(localStorage.getItem('kl:serverToken')).toBe('work-tok');
    expect(getToasts().map((t) => t.label)).toContain('Connected to server');
    expect(screen.getByText('work')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // And back again: home's login was kept.
    await user.click(screen.getByRole('button', { name: 'switch…' }));
    await user.click(row(/^home/));
    await vi.waitFor(() => expect(localStorage.getItem('kl:serverUrl')).toBe(HOME));
    expect(localStorage.getItem('kl:serverToken')).toBe('home-tok');
  });

  it('asks to log in to a server with no login on this device', async () => {
    const user = userEvent.setup();
    remember([
      { url: HOME, name: 'home' },
      { url: WORK, name: 'work' }
    ]);
    servers();
    renderPicker();
    await user.click(screen.getByRole('button', { name: 'switch…' }));
    await user.click(row(/^work/));
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/login'));
    expect(localStorage.getItem('kl:serverToken')).toBeNull();
  });

  it('goes straight to the library of a demo, which has no login', async () => {
    const user = userEvent.setup();
    remember([
      { url: HOME, name: 'home' },
      { url: WORK, name: 'work' }
    ]);
    fakeServer(() => json({ needed: false, demo: true }));
    renderPicker();
    await user.click(screen.getByRole('button', { name: 'switch…' }));
    await user.click(row(/^work/));
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/'));
    expect(nav.goto).not.toHaveBeenCalledWith('/login');
    expect(localStorage.getItem('kl:serverUrl')).toBe(WORK);
  });

  it('says on its row why a server would not connect, and stays on the old one', async () => {
    const user = userEvent.setup();
    remember([
      { url: HOME, name: 'home' },
      { url: WORK, name: 'work' }
    ]);
    servers(WORK);
    renderPicker();
    await user.click(screen.getByRole('button', { name: 'switch…' }));
    await user.click(row(/^work/));
    await vi.waitFor(() => expect(row(/^work/)).toHaveTextContent('Server responded with 502'));
    expect(nav.goto).not.toHaveBeenCalled();
    expect(localStorage.getItem('kl:serverUrl')).toBe(HOME);
    expect(localStorage.getItem('kl:serverToken')).toBe('home-tok');
  });
});

describe('adding', () => {
  it('opens the form at once when there are no servers yet', async () => {
    const user = userEvent.setup();
    renderPicker();
    expect(screen.getByText('Not connected to a server')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'connect…' }));
    expect(within(form()).getByRole('textbox', { name: 'Server URL' })).toHaveValue('');
  });

  it('checks the address as it is typed, then adds and connects with its name', async () => {
    const user = userEvent.setup();
    servers();
    renderPicker();
    await user.click(screen.getByRole('button', { name: 'connect…' }));
    const add = within(form()).getByRole('button', { name: 'add & connect' });
    expect(add).toBeDisabled();
    await user.type(
      within(form()).getByRole('textbox', { name: 'Server URL' }),
      '192.168.1.5:3000'
    );
    await user.type(within(form()).getByRole('textbox', { name: 'Name' }), ' home ');
    await vi.waitFor(
      () => expect(within(form()).getByRole('status')).toHaveTextContent('Server found'),
      {
        timeout: 2000
      }
    );
    await user.click(add);
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/login'));
    expect(localStorage.getItem('kl:serverUrl')).toBe(HOME);
    expect(screen.getByText('home')).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('kl:servers')!)).toEqual([{ url: HOME, name: 'home' }]);
  });

  it('says why an address is no server, and keeps add & connect off', async () => {
    const user = userEvent.setup();
    // A server from before accounts: the route falls through to its page.
    fakeServer(() => new Response('<!doctype html>', { headers: { 'Content-Type': 'text/html' } }));
    renderPicker();
    await user.click(screen.getByRole('button', { name: 'connect…' }));
    const box = within(form()).getByRole('textbox', { name: 'Server URL' });
    await user.type(box, '192.168.1.5:3000');
    expect(
      await within(form()).findByText(
        'Not a konigslibrary server, or an outdated one',
        {},
        { timeout: 2000 }
      )
    ).toBeInTheDocument();
    expect(box).toHaveAttribute('aria-invalid', 'true');
    expect(within(form()).getByRole('button', { name: 'add & connect' })).toBeDisabled();
  });
});

describe('editing', () => {
  it('renames a server', async () => {
    const user = userEvent.setup();
    remember([
      { url: HOME, name: 'home' },
      { url: WORK, name: '' }
    ]);
    servers();
    renderPicker();
    await user.click(screen.getByRole('button', { name: 'switch…' }));
    await user.click(within(switcher()).getByRole('button', { name: 'Edit library.example.com' }));
    await user.type(within(form('Edit server')).getByRole('textbox', { name: 'Name' }), 'work');
    await user.click(within(form('Edit server')).getByRole('button', { name: 'save' }));
    expect(row(/^work/)).toHaveTextContent(WORK);
    expect(localStorage.getItem('kl:serverUrl')).toBe(HOME);
  });

  it('moves the connected server to a new address, keeping its login', async () => {
    const user = userEvent.setup();
    remember([{ url: HOME, name: 'home' }]);
    servers();
    renderPicker();
    await user.click(screen.getByRole('button', { name: 'switch…' }));
    await user.click(within(switcher()).getByRole('button', { name: 'Edit home' }));
    const box = within(form('Edit server')).getByRole('textbox', { name: 'Server URL' });
    await user.clear(box);
    await user.type(box, '192.168.1.9:3000');
    await user.click(within(form('Edit server')).getByRole('button', { name: 'save' }));
    expect(localStorage.getItem('kl:serverUrl')).toBe('http://192.168.1.9:3000');
    expect(localStorage.getItem('kl:serverToken')).toBe('home-tok');
    expect(row(/^home/)).toHaveAttribute('aria-current', 'true');
  });

  it('removes a server and its login', async () => {
    const user = userEvent.setup();
    remember([
      { url: HOME, name: 'home' },
      { url: WORK, name: 'work', token: 'work-tok' }
    ]);
    servers();
    renderPicker();
    await user.click(screen.getByRole('button', { name: 'switch…' }));
    await user.click(within(switcher()).getByRole('button', { name: 'Edit work' }));
    await user.click(within(form('Edit server')).getByRole('button', { name: /remove/ }));
    await user.click(screen.getByRole('button', { name: 'remove' }));
    expect(within(switcher()).queryByRole('button', { name: /^work/ })).not.toBeInTheDocument();
    expect(localStorage.getItem('kl:servers')).not.toContain('work-tok');
    expect(localStorage.getItem('kl:serverToken')).toBe('home-tok');
  });

  it('removing the connected server leaves the app with none', async () => {
    const user = userEvent.setup();
    remember([{ url: HOME, name: 'home' }]);
    servers();
    renderPicker();
    await user.click(screen.getByRole('button', { name: 'switch…' }));
    await user.click(within(switcher()).getByRole('button', { name: 'Edit home' }));
    await user.click(within(form('Edit server')).getByRole('button', { name: /remove/ }));
    await user.click(screen.getByRole('button', { name: 'remove' }));
    await user.click(within(switcher()).getByRole('button', { name: 'close' }));
    expect(screen.getByText('Not connected to a server')).toBeInTheDocument();
    expect(localStorage.getItem('kl:serverUrl')).toBeNull();
    expect(localStorage.getItem('kl:serverToken')).toBeNull();
  });
});
