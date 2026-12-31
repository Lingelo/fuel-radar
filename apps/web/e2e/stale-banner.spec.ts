import { expect, test, type Page } from '@playwright/test';
import { BAYONNE, stubExternalHosts } from './stubs.ts';
import { dragBy, dragTo, mapStatusChip, settledState, zoomTo } from './map.ts';

/*
 * The « Prix Espagne non rafraîchis » banner only shows where it matters: a
 * late country in the visible area, fuel mode. Real station files of the
 * repository, simulated meta.json. The two projects cover the two places of
 * the banner: the sidebar (desktop) and the map overlay (phone).
 */

const H = 3600_000;
const ANTONY = { lat: 48.7533, lng: 2.2967 };
const SAN_SEBASTIAN = { lat: 43.3183, lng: -1.9812 };
const IRUN = { lat: 43.338, lng: -1.789 };
const BADAJOZ = { lat: 38.8794, lng: -6.9707 };
const LISBON = { lat: 38.7223, lng: -9.1393 };

type Country = 'FR' | 'ES' | 'PT';

/** meta.json where the `late` countries have a 60 h old reading. */
async function stubLate(page: Page, late: Country[]) {
  const reading = (c: Country) => ({
    lastUpdate: new Date(Date.now() - (late.includes(c) ? 60 : 1) * H).toISOString(),
    stations: 9000,
    status: late.includes(c) ? 'stale' : 'ok',
  });
  const body = JSON.stringify({
    lastUpdate: new Date(Date.now() - (late.length ? 60 : 1) * H).toISOString(),
    countries: { FR: reading('FR'), ES: reading('ES'), PT: reading('PT') },
  });
  await page.route(/\/data\/meta\.json/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body }));
}

/** One line per late country. The station rows say « Prix Espagne non rafraîchis » too, outside any role="status". */
const BANNER_LINE = '[role="status"] p';
const banner = (page: Page) => page.locator(BANNER_LINE, { hasText: /^Prix .+ non rafraîchis : relevé du/ }).filter({ visible: true });
const modeButton = (page: Page, name: 'Carburants' | 'Bornes') =>
  page.getByRole('group', { name: 'Mode de la carte' }).filter({ visible: true }).getByRole('button', { name });

/** The map is still, meta.json is read and the area is loaded: an absent banner is then a decision. */
async function viewLoaded(page: Page) {
  await settledState(page);
  await page.waitForTimeout(500); // > the 350 ms settle delay of a view load
  await expect(mapStatusChip(page, 'loading')).toBeHidden();
}

async function openAt(page: Page, at: { lat: number; lng: number }) {
  const meta = page.waitForResponse(/\/data\/meta\.json/);
  await page.goto(`/?lat=${at.lat}&lng=${at.lng}`);
  await meta;
  await viewLoaded(page);
}

test.beforeEach(async ({ page }) => {
  await stubExternalHosts(page);
});

test('1. Antony, Espagne en retard : pas de bandeau ; Réglages montre toujours les trois pays', async ({ page }) => {
  await stubLate(page, ['ES']);
  await openAt(page, ANTONY);
  await expect(banner(page)).toHaveCount(0);

  await page.getByRole('button', { name: 'Réglages' }).filter({ visible: true }).first().click();
  const rows = page.getByRole('status').filter({ hasText: 'Espagne' });
  for (const country of ['France', 'Espagne', 'Portugal']) await expect(rows).toContainText(country);
  await expect(rows.getByText(/^\d\d\/\d\d\/\d{4} \d\d:\d\d.* · il y a \d+ /), 'un relevé daté par pays').toHaveCount(3);
});

test('2. zone en Espagne : le bandeau s’affiche, « Masquer » le retire et il ne revient pas en bougeant', async ({ page }) => {
  await stubLate(page, ['ES']);
  await openAt(page, SAN_SEBASTIAN);
  await expect(banner(page)).toHaveCount(1);
  await expect(banner(page)).toContainText('Prix Espagne non rafraîchis : relevé du');

  await page.getByRole('button', { name: 'Masquer', exact: true }).filter({ visible: true }).click();
  await expect(banner(page)).toHaveCount(0);
  await dragBy(page, 0.3, 0);
  await viewLoaded(page);
  await expect(banner(page)).toHaveCount(0);
});

test('3. frontière : il apparaît dès que l’Espagne entre dans la vue, disparaît quand elle en sort', async ({ page }) => {
  await stubLate(page, ['ES']);
  await openAt(page, BAYONNE);
  await zoomTo(page, 12);
  await viewLoaded(page);
  await expect(banner(page)).toHaveCount(0);

  await dragTo(page, IRUN.lat, IRUN.lng);
  await expect(banner(page)).toHaveCount(1);

  // Zoomed out, Bayonne's circle is back on screen to anchor the way back; Spain is still in view.
  await zoomTo(page, 10);
  await viewLoaded(page);
  await expect(banner(page)).toHaveCount(1);
  await dragTo(page, BAYONNE.lat, BAYONNE.lng);
  await zoomTo(page, 12);
  await viewLoaded(page);
  await expect(banner(page)).toHaveCount(0);
});

test('4. calque Bornes : jamais de bandeau ; retour aux carburants : il revient', async ({ page }) => {
  await stubLate(page, ['ES']);
  await openAt(page, SAN_SEBASTIAN);
  await expect(banner(page)).toHaveCount(1);

  await modeButton(page, 'Bornes').click();
  await expect(banner(page)).toHaveCount(0);
  await dragBy(page, 0.3, 0);
  await viewLoaded(page);
  await expect(banner(page)).toHaveCount(0);

  await modeButton(page, 'Carburants').click();
  await expect(banner(page)).toHaveCount(1);
});

test('5. la règle vaut pour chaque pays : seul celui de la zone est nommé', async ({ page }) => {
  await stubLate(page, ['FR', 'ES', 'PT']);
  await openAt(page, LISBON);
  await expect(banner(page)).toHaveCount(1);
  await expect(banner(page)).toContainText('Prix Portugal');
  await openAt(page, ANTONY);
  await expect(banner(page)).toHaveCount(1);
  await expect(banner(page)).toContainText('Prix France');
});

test('5 bis. un pays masqué ne revient pas avec son voisin', async ({ page }) => {
  await stubLate(page, ['ES', 'PT']);
  await openAt(page, SAN_SEBASTIAN);
  await page.getByRole('button', { name: 'Masquer', exact: true }).filter({ visible: true }).click();
  await expect(banner(page)).toHaveCount(0);
  await openAt(page, BADAJOZ); // same session; zoom 10: Badajoz and Elvas
  await zoomTo(page, 10);
  await viewLoaded(page);
  await expect(banner(page)).toHaveCount(1);
  await expect(banner(page)).toContainText('Prix Portugal');
});

test('6. d’une province espagnole à l’autre, fichiers lents : le bandeau ne clignote pas', async ({ page }) => {
  await stubLate(page, ['ES']);
  let slow = false;
  let delayed = 0;
  await page.route(/\/data\/departments\/ES-/, async (route) => {
    if (slow) {
      delayed += 1;
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    await route.fallback();
  });
  await openAt(page, SAN_SEBASTIAN);
  await zoomTo(page, 11);
  await viewLoaded(page);
  await expect(banner(page)).toHaveCount(1);

  // Counts every DOM change after which no banner is left in the page.
  await page.evaluate((selector) => {
    const w = window as unknown as { bannerGone: number };
    w.bannerGone = 0;
    new MutationObserver(() => {
      const lines = [...document.querySelectorAll(selector)];
      if (!lines.some((p) => p.textContent?.startsWith('Prix Espagne non rafraîchis'))) w.bannerGone += 1;
    }).observe(document.body, { childList: true, subtree: true });
  }, BANNER_LINE);
  slow = true;
  for (let i = 0; i < 6 && delayed === 0; i += 1) {
    await dragBy(page, 0.4, 0); // westwards: Bilbao
    await page.waitForTimeout(500);
  }
  expect(delayed, 'une autre province s’est chargée').toBeGreaterThan(0);
  await viewLoaded(page);
  await expect(banner(page)).toHaveCount(1);
  expect(await page.evaluate(() => (window as unknown as { bannerGone: number }).bannerGone)).toBe(0);
});
