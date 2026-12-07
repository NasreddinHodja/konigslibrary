#!/usr/bin/env bun
// The app's screenshots, from the app itself:
//
// - static/help/: the About page's, and the README's phone ones. browser.png
//   is the web app's start page; the rest the self-hosted app at a desktop
//   (PNG) and a phone (JPEG) size: library, a manga's chapters, and its first
//   chapter open. The PWA manifest and the AppStream metainfo use them too.
// - docs/shots/: og.png (the public site's link preview) and social.png
//   (the repo's, uploaded in GitHub's settings by hand), the app's name over
//   the desktop and phone shots, in the app's own panels and texture. Not in
//   static/, which every build ships.
//
// Reads the library at SHOTS_LIBRARY, a folder laid out as
// docs/guide/library.org says, and features SHOTS_MANGA, or else its first
// manga. Its own server state lives in test-results/screenshots/.
//
//   SHOTS_LIBRARY=~/shots-library SHOTS_MANGA='Some title' bun run screenshots
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';

const LIBRARY = process.env.SHOTS_LIBRARY;
if (!LIBRARY || !existsSync(LIBRARY)) {
  console.error('Set SHOTS_LIBRARY to a library folder (docs/guide/library.org).');
  process.exit(1);
}
const FEATURED = process.env.SHOTS_MANGA;

const STATE = 'test-results/screenshots';
const RAW = join(STATE, 'raw');
const HELP = 'static/help';
const SHOTS = 'docs/shots';

const SERVER_PORT = '3180';
const APP_PORT = '5180';
const APP = `http://localhost:${APP_PORT}`;
const SETUP_TOKEN = 'screenshots-setup-token-0123456789';
const ADMIN = { username: 'shots', password: 'shots-password' };

// The About page's are in dusk; the composites put dawn's
// desktop next to dusk's phone.
const PALETTES = {
  dawn: { bg: '#f3f2fa', fg: '#1d2140', ink: '#8a2560' },
  dusk: { bg: '#171a2b', fg: '#ece6f3', ink: '#f7b2d6' }
};
const HELP_PALETTE = 'dusk';

const VIEWPORTS = {
  desktop: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 },
  mobile: {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true
  }
};

/// The page the reader shot centres, per size; the first where unset.
const READER_PAGE = { mobile: 4 };

const COMPOSITES = {
  og: { width: 1200, height: 630 },
  social: { width: 1280, height: 640 }
};

const VITE = 'node_modules/.bin/vite';
const KLSERVER = 'crates/target/debug/konigslibrary-server';

const children = [];

function start(cmd, args, env) {
  const child = spawn(cmd, args, { stdio: 'inherit', env: { ...process.env, ...env } });
  children.push(child);
  return child;
}

/// Stops every server and waits for them, so the next one gets the port.
function stopAll() {
  return Promise.all(
    children.splice(0).map(
      (child) =>
        new Promise((resolve) => {
          if (child.exitCode !== null) return resolve();
          child.once('exit', resolve);
          child.kill('SIGTERM');
        })
    )
  );
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => stopAll().then(() => process.exit(1)));
}

function run(cmd, args) {
  if (spawnSync(cmd, args, { stdio: 'inherit' }).status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} failed`);
  }
}

/// Polls `url` until it answers: the first run compiles klserver.
async function waitFor(url, timeout = 300_000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${url} didn't answer`);
}

/// The fonts and every image in view loaded. Images out of view are left
/// out: a lazy one never loads, so its decode() never settles.
async function settle(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const inView = (img) => {
      const r = img.getBoundingClientRect();
      return r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
    };
    const loads = [...document.images]
      .filter((img) => inView(img) && !img.complete)
      .map((img) => img.decode().catch(() => null));
    await Promise.race([Promise.all(loads), new Promise((r) => setTimeout(r, 10_000))]);
  });
  // Whatever the page started fetching on its way in.
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => null);
}

function context(browser, viewport, palette, storageState) {
  return browser
    .newContext({ ...VIEWPORTS[viewport], storageState, reducedMotion: 'reduce' })
    .then(async (ctx) => {
      await ctx.addInitScript(
        ([theme]) => {
          localStorage.setItem('kl:theme', JSON.stringify(theme));
          localStorage.setItem('kl:tutorial:pageTurn', '1');
          localStorage.setItem('kl:tutorial:scroll', '1');
        },
        [PALETTES[palette]]
      );
      return ctx;
    });
}

const raw = (palette, name, viewport) =>
  join(RAW, `${palette}-${name}-${viewport}.${viewport === 'mobile' ? 'jpeg' : 'png'}`);

const capture = (page, path) =>
  page.screenshot({ path, ...(path.endsWith('.jpeg') ? { type: 'jpeg', quality: 85 } : {}) });

async function shoot(page, path) {
  await settle(page);
  await capture(page, path);
}

/// The web app's start page: its name and Open folder, as the About page's
/// "in this browser" shows them.
async function shootBrowser(browser) {
  start(VITE, ['dev', '--port', APP_PORT, '--strictPort'], { LOCAL_BUILD: '' });
  await waitFor(APP);
  const ctx = await context(browser, 'desktop', HELP_PALETTE);
  const page = await ctx.newPage();
  await page.goto(APP);
  const title = page.getByRole('heading', { level: 1, name: 'KONIGSLIBRARY' });
  const open = page.getByRole('button', { name: /open folder/ });
  await open.waitFor({ timeout: 120_000 });
  await settle(page);
  const [a, b] = [await title.boundingBox(), await open.boundingBox()];
  const pad = 48;
  const clip = {
    x: Math.min(a.x, b.x) - pad,
    y: a.y - pad,
    width: Math.max(a.x + a.width, b.x + b.width) - Math.min(a.x, b.x) + 2 * pad,
    height: b.y + b.height - a.y + 2 * pad
  };
  await page.screenshot({ path: join(HELP, 'browser.png'), clip });
  await ctx.close();
  await stopAll();
}

/// Sets the server up and keeps the session, as e2e/global-setup.ts does.
async function logIn(browser) {
  const page = await browser.newPage();
  await page.goto(`${APP}/login`);
  await page.getByLabel('setup token').fill(SETUP_TOKEN, { timeout: 120_000 });
  await page.getByLabel('username').fill(ADMIN.username);
  await page.getByLabel('password').fill(ADMIN.password);
  await page.getByLabel('password').press('Enter');
  await page
    .getByRole('button', { name: /^Open / })
    .first()
    .waitFor({ timeout: 120_000 });
  const state = await page.context().storageState();
  await page.close();
  return state;
}

/// Searched for first: the library only renders the cards in view.
async function openManga(page, manga) {
  const search = page.getByRole('textbox', { name: 'Search library' });
  await search.fill(manga);
  await page.getByRole('button', { name: `Open ${manga}`, exact: true }).click();
  await page.getByRole('heading', { level: 1, name: manga }).waitFor();
}

/// Library, manga and reader in one palette at one size. The chapter is read
/// first, so the manga and the library show where it was left.
async function shootApp(browser, state, palette, viewport, manga) {
  const ctx = await context(browser, viewport, palette, state);
  const page = await ctx.newPage();
  await page.goto(APP);

  await openManga(page, manga);
  await page
    .getByRole('button', { name: / — \d+ pages?$/ })
    .first()
    .click();
  const pages = page.getByRole('region', { name: 'Manga pages' });
  await pages.waitFor();
  if (READER_PAGE[viewport]) {
    // Each page is a data-page block in the scroll viewer
    // (PageScrollViewer.svelte), there before its image loads.
    await pages
      .locator(`[data-page="${READER_PAGE[viewport] - 1}"]`)
      .evaluate((el) => el.scrollIntoView({ block: 'center' }));
  }
  await settle(page);
  // The HUD shows for its first 3s, maybe before the page loaded: once it's
  // gone, a tap in the middle brings it back.
  await page.waitForTimeout(3500);
  const box = await pages.boundingBox();
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  if (VIEWPORTS[viewport].hasTouch) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
  await page.waitForTimeout(300);
  await capture(page, raw(palette, 'reader', viewport));

  await page.goto(APP);
  await openManga(page, manga);
  await shoot(page, raw(palette, 'manga', viewport));

  await page.goto(APP);
  await page
    .getByRole('button', { name: /^Open / })
    .first()
    .waitFor();
  await shoot(page, raw(palette, 'home', viewport));
  await ctx.close();
}

const dataUrl = (path) =>
  `data:image/${path.endsWith('.jpeg') ? 'jpeg' : 'png'};base64,${readFileSync(path).toString('base64')}`;

/// A page on the app's own origin, so it takes layout.css and applyTheme
/// from Vite: the texture, panels and font are the app's.
function compositeHtml({ width, height }, desktop, phone) {
  const unit = height / 630;
  const px = (n) => `${Math.round(n * unit)}px`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  @font-face { font-family: 'VGA'; src: url('/fonts/WebPlus_IBM_VGA_9x16.woff') format('woff'); }
  html, body { margin: 0; width: ${width}px; height: ${height}px; overflow: hidden; }
  body { position: relative; font-family: 'VGA', monospace; -webkit-font-smoothing: none; }
  .frame {
    position: absolute;
    border: 1px solid var(--color-ink);
    background: var(--color-bg);
    box-shadow: ${px(4)} ${px(4)} 0 var(--color-ink2), ${px(8)} ${px(8)} 0 var(--color-ink3);
    line-height: 0;
  }
  .frame img { display: block; width: 100%; }
  .name {
    position: absolute; left: 50%; top: ${px(40)}; transform: translateX(-50%);
    padding: ${px(8)} ${px(20)};
    font-size: ${px(64)}; line-height: 1.25; color: var(--color-fg);
  }
  /* Centred under the name, the phone over the desktop's left edge. */
  .desktop { left: calc(50% - ${px(260)}); top: ${px(180)}; width: ${px(640)}; }
  .phone { left: calc(50% - ${px(370)}); top: ${px(220)}; width: ${px(160)}; }
</style>
<script type="module">
  import '/src/routes/layout.css';
  import { applyTheme } from '/src/lib/theme/index.ts';
  applyTheme(${JSON.stringify(PALETTES.dusk)});
  window.composed = true;
</script>
</head>
<body>
  <div class="frame name">KONIGSLIBRARY</div>
  <div class="frame desktop"><img src="${dataUrl(desktop)}" alt="" /></div>
  <div class="frame phone"><img src="${dataUrl(phone)}" alt="" /></div>
</body>
</html>`;
}

async function shootComposites(browser) {
  for (const [name, size] of Object.entries(COMPOSITES)) {
    const ctx = await browser.newContext({ viewport: size, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const url = `${APP}/__composite`;
    const html = compositeHtml(
      size,
      raw('dawn', 'manga', 'desktop'),
      raw('dusk', 'reader', 'mobile')
    );
    await page.route(url, (route) => route.fulfill({ contentType: 'text/html', body: html }));
    await page.goto(url);
    await page.waitForFunction(() => window.composed);
    // The texture is redrawn in dusk's colours asynchronously.
    await page.waitForFunction(() =>
      document.documentElement.style.getPropertyValue('--texture').startsWith('url(')
    );
    await settle(page);
    await page.screenshot({ path: join(SHOTS, `${name}.png`) });
    await ctx.close();
  }
}

async function main() {
  rmSync(STATE, { recursive: true, force: true });
  for (const dir of [RAW, HELP, SHOTS]) mkdirSync(dir, { recursive: true });
  run('bun', ['run', 'build:wasm']);
  run('cargo', ['build', '--manifest-path', 'crates/Cargo.toml', '-p', 'klserver']);

  const browser = await chromium.launch();
  try {
    await shootBrowser(browser);

    start(KLSERVER, [], {
      PORT: SERVER_PORT,
      HOST: '127.0.0.1',
      NO_BROWSER: '1',
      MANGA_DIR: LIBRARY,
      KL_DB: join(STATE, 'library.db'),
      KL_AUTH_DB: join(STATE, 'auth.db'),
      KL_SETUP_TOKEN: SETUP_TOKEN
    });
    start(VITE, ['dev', '--port', APP_PORT, '--strictPort'], {
      LOCAL_BUILD: '1',
      KL_SERVER_PORT: SERVER_PORT
    });
    await waitFor(`${APP}/api/ping`);

    const state = await logIn(browser);
    let manga = FEATURED;
    if (!manga) {
      const page = await browser.newPage({ storageState: state });
      await page.goto(APP);
      // A card is named by its cover's alt (MangaCard.svelte): the first with
      // a cover.
      const cover = page.locator('img[alt^="Open "]').first();
      manga = (await cover.getAttribute('alt', { timeout: 30_000 })).replace(/^Open /, '');
      await page.close();
    }
    console.log(`featuring ${manga}`);

    for (const palette of Object.keys(PALETTES)) {
      for (const viewport of Object.keys(VIEWPORTS)) {
        await shootApp(browser, state, palette, viewport, manga);
      }
    }
    for (const name of ['home', 'manga', 'reader']) {
      for (const viewport of Object.keys(VIEWPORTS)) {
        const from = raw(HELP_PALETTE, name, viewport);
        copyFileSync(from, join(HELP, from.slice(from.indexOf(`${name}-`))));
      }
    }
    await shootComposites(browser);
  } finally {
    await browser.close();
    await stopAll();
  }
  console.log(`wrote ${HELP}/ and ${SHOTS}/`);
}

main().catch(async (e) => {
  console.error(e);
  await stopAll();
  process.exit(1);
});
