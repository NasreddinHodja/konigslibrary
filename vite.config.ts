import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import adapterStatic from '@sveltejs/adapter-static';
import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { svelteTesting } from '@testing-library/svelte/vite';
import { defineConfig } from 'vitest/config';

// LOCAL_BUILD makes the client talk to its own origin's API, which in dev is the
// Vite dev server — and the API lives in the klserver binary, not in SvelteKit.
// Without this proxy every /api call falls through to the SPA fallback and comes
// back as HTML.
const apiPort = process.env.KL_SERVER_PORT || '3000';

/** `app.html`'s inline scripts as CSP hashes: SvelteKit only hashes its own. */
function appHtmlScriptHashes() {
  const html = readFileSync(new URL('./src/app.html', import.meta.url), 'utf8');
  return [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
    ([, body]) => `sha256-${createHash('sha256').update(body).digest('base64')}` as const
  );
}

/**
 * The public site's policy. klserver sends its own as a header
 * (`crates/klserver/src/headers.rs`) and Tauri has `tauri.conf.json`'s, so
 * this is for STATIC_BUILD only. It goes in a `<meta>`, so
 * `frame-ancestors` is in `vercel.json` instead. `connect-src` allows any
 * server, since the reader connects to whichever one the user types in.
 */
const staticCsp: NonNullable<Parameters<typeof sveltekit>[0]>['csp'] = {
  mode: 'hash',
  directives: {
    'default-src': ['self'],
    'script-src': ['self', 'wasm-unsafe-eval', ...appHtmlScriptHashes()],
    'style-src': ['self', 'unsafe-inline'],
    'img-src': ['self', 'blob:', 'data:'],
    'connect-src': ['self', 'blob:', 'http:', 'https:'],
    'object-src': ['none'],
    'base-uri': ['none'],
    'form-action': ['self']
  }
};

export default defineConfig({
  plugins: [
    tailwindcss(),
    sveltekit({
      // LOCAL_BUILD used to mean adapter-node, because the API lived in
      // src/routes/api/**. Those handlers are now the konigslibrary-server
      // binary, so the local build is plain static assets that binary serves —
      // same output shape as the Tauri build. STATIC_BUILD is the public
      // Vercel site: also backend-free (no src/routes/api/** to route SSR to),
      // but unlike LOCAL_BUILD it has no origin API standing behind it, so it
      // keeps the service worker registered for offline/PWA use.
      //
      // LOCAL_BUILD gets its own output directory (build-local/, see
      // KL_STATIC_DIR in konigslibrary.service and static_dir() in
      // crates/klserver/src/main.rs) rather than sharing build/ with the
      // Tauri/website builds — those are one-shot (consumed once at their own
      // build time), but the local server keeps re-reading its directory from
      // disk for as long as it runs, so a later unrelated build overwriting
      // build/ would silently swap out what it serves.
      adapter: process.env.LOCAL_BUILD
        ? adapterStatic({
            fallback: 'index.html',
            strict: false,
            pages: 'build-local',
            assets: 'build-local'
          })
        : process.env.TAURI_BUILD || process.env.STATIC_BUILD
          ? adapterStatic({ fallback: 'index.html', strict: false })
          : // Imported only here: on load it detects the platform and installs
            // that platform's adapter, which on Vercel broke the static build.
            (await import('@sveltejs/adapter-auto')).default(),
      csp: process.env.STATIC_BUILD ? staticCsp : undefined,
      serviceWorker: {
        register: !process.env.LOCAL_BUILD && !process.env.TAURI_BUILD
      },
      // SvelteKit 2 didn't poll for a new deployment; the apps and the local
      // server only change with a new build.
      version: { pollInterval: 0 }
    })
  ],
  server: {
    host: process.env.TAURI_DEV_HOST || 'localhost',
    proxy: process.env.LOCAL_BUILD
      ? {
          '/api': {
            target: `http://127.0.0.1:${apiPort}`,
            changeOrigin: false
          }
        }
      : undefined
  },
  define: {
    __LOCAL_BUILD__: JSON.stringify(!!process.env.LOCAL_BUILD)
  },
  test: {
    // Undoes every vi.stubGlobal (the fake server's fetch) and vi.spyOn after
    // each test.
    unstubGlobals: true,
    restoreMocks: true,
    // And forgets what every vi.fn() was called with.
    clearMocks: true,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,svelte}'],
      exclude: ['src/**/*.test.ts', 'src/lib/testing/**', 'src/**/*.d.ts'],
      reporter: ['text-summary', 'html', 'json-summary', 'lcov']
    },
    projects: [
      // Plain modules run in node. Anything with runes or a component needs
      // Svelte's browser build and a DOM, so it is named *.svelte.test.ts.
      {
        extends: true,
        test: {
          name: 'node',
          environment: 'node',
          include: ['src/**/*.test.ts'],
          exclude: ['src/**/*.svelte.test.ts']
        }
      },
      {
        extends: true,
        plugins: [svelteTesting()],
        test: {
          name: 'dom',
          environment: 'jsdom',
          include: ['src/**/*.svelte.test.ts'],
          setupFiles: ['src/lib/testing/setup-dom.ts'],
          // The benches time the parser, which runs in node.
          benchmark: { include: [] }
        }
      }
    ]
  }
});
