import { defineConfig, devices } from '@playwright/test';

/*
 * End-to-end tests of the map (SPEC A12). Chromium only, two sizes: the
 * desktop layout (sidebar) and the phone layout (floating search, bottom
 * sheet). The app runs on Vite's dev server: base `/`, no service worker
 * (so a data request always reaches `page.route`). Every external host is
 * stubbed by the tests (e2e/stubs.ts): no network, deterministic.
 */
const PORT = 5179;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: `http://localhost:${PORT}`,
    locale: 'fr-FR',
    timezoneId: 'Europe/Paris',
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'desktop-1280',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
    {
      name: 'mobile-390',
      // Phone layout (< md breakpoint), driven with the mouse: the drag is the
      // same Leaflet gesture (pointer events) and stays deterministic.
      use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 } },
    },
  ],
  webServer: {
    command: `npx vite --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
