import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { BAYONNE, searchBayonne, stubExternalHosts, stubReadings } from './stubs.ts';
import { dragTo, mapStatusChip, settledState, stationMarkers, zoomTo } from './map.ts';

/*
 * A passing outage of the host (503) is never shown as « no station here »
 * (SPEC S12): the app says it, keeps the last good copy, and « Réessayer »
 * asks again. The outage is a switch, not « the first request »: it lasts as
 * long as the test wants, whatever the app asks for meanwhile.
 */

const DATA = new URL('../public/data/', import.meta.url);
const readJson = (path: string) => JSON.parse(readFileSync(new URL(path, DATA), 'utf8'));

interface StationRow {
  id: number;
  lat: number;
  lng: number;
  brand?: string;
  fuels: Record<string, unknown>;
}

const distance2 = (s: StationRow) => (s.lat - BAYONNE.lat) ** 2 + ((s.lng - BAYONNE.lng) * Math.cos((BAYONNE.lat * Math.PI) / 180)) ** 2;
/** Diesel stations of a file, nearest to Bayonne first. */
const nearest = (key: string) =>
  (readJson(`departments/${key}.json`) as StationRow[]).filter((s) => s.fuels.Gazole).sort((a, b) => distance2(a) - distance2(b));

const SPAIN = nearest('ES-20')[0];
const LOCAL = nearest('64')[0];
/** Without a position, a station page only searches the eight files of Île-de-France. */
const PARIS = (readJson('departments/75.json') as StationRow[]).find((s) => s.fuels.Gazole)!;

const ALL_STATIONS = /\/data\/departments\/[^/]+\.json/;
const SPANISH = /\/data\/departments\/ES-[^/]+\.json/;
const ZONE_ERROR = 'Impossible de charger les stations de cette zone.';
const LAST_KNOWN = 'Mise à jour impossible : derniers prix connus.';

/** Files matching `url` answer 503 — an HTML error page, like GitHub Pages — while `down` is true. */
async function outage(page: Page, url: RegExp, down = true) {
  const state = { down };
  await page.route(url, (route) =>
    state.down ? route.fulfill({ status: 503, contentType: 'text/html', body: '<h1>Service Unavailable</h1>' }) : route.fallback(),
  );
  return state;
}

const retry = (notice: Locator) => notice.getByRole('button', { name: 'Réessayer' }).click();
const pin = (page: Page, s: StationRow) => page.locator(`[data-station-id="${s.id}"]`);

test.beforeEach(async ({ page }) => {
  await stubExternalHosts(page);
});

test('1. zone espagnole en 503 : le message, puis « Réessayer » affiche les stations', async ({ page }) => {
  const host = await outage(page, SPANISH);
  await page.goto('/');
  await searchBayonne(page);
  await expect(stationMarkers(page).first()).toBeAttached();
  await zoomTo(page, 12);
  await dragTo(page, SPAIN.lat, SPAIN.lng);
  const error = mapStatusChip(page, 'viewportError');
  await expect(error).toContainText(ZONE_ERROR);
  await expect(error).toHaveAttribute('role', 'alert');

  // Still down: the new attempt really asks again, and the message stays.
  const again = page.waitForResponse((r) => SPANISH.test(r.url()) && r.status() === 503);
  await retry(error);
  await again;
  await expect(error).toBeVisible();

  host.down = false;
  await retry(error);
  await expect(error).toBeHidden();
  await zoomTo(page, 15);
  await expect(pin(page, SPAIN)).toBeInViewport();
});

test('2. un des fichiers du rayon en 503 : les autres stations restent, le message dit qu’il en manque, « Réessayer » les ajoute', async ({ page }) => {
  // The radius of Bayonne also covers the Landes (40.json), which still answers.
  const host = await outage(page, /\/data\/departments\/64\.json/);
  await page.goto('/');
  await searchBayonne(page);
  const error = mapStatusChip(page, 'viewportError');
  await expect(error).toContainText(ZONE_ERROR);
  await expect(stationMarkers(page).first()).toBeAttached();

  host.down = false;
  await retry(error);
  await expect(error).toBeHidden();
  await dragTo(page, LOCAL.lat, LOCAL.lng);
  await zoomTo(page, 15);
  await expect(pin(page, LOCAL)).toBeInViewport();
});

test('2 bis. tout le rayon en 503 : le message, puis « Réessayer » affiche les stations et cadre la carte dessus', async ({ page, browser }) => {
  const host = await outage(page, ALL_STATIONS);
  await page.goto('/');
  await searchBayonne(page);
  const error = mapStatusChip(page, 'viewportError');
  await expect(error).toContainText(ZONE_ERROR);
  await expect(page.getByText(/^Aucune station/)).toHaveCount(0);
  await expect(stationMarkers(page)).toHaveCount(0);
  const unframed = await settledState(page);

  host.down = false;
  await retry(error);
  await expect(error).toBeHidden();
  await expect(stationMarkers(page).first()).toBeAttached();
  const framed = await settledState(page);

  // Same framing as a search that never failed.
  const context = await browser.newContext({ viewport: page.viewportSize(), locale: 'fr-FR', serviceWorkers: 'block' });
  const clean = await context.newPage();
  await stubExternalHosts(clean);
  await clean.goto(page.url().replace(/#.*$/, ''));
  await searchBayonne(clean);
  await expect(stationMarkers(clean).first()).toBeAttached();
  const expected = await settledState(clean);
  await context.close();
  expect(unframed.zoom, 'sinon ce test ne prouverait rien').not.toBe(expected.zoom);
  expect(framed.zoom).toBe(expected.zoom);
  expect(Math.abs(framed.origin!.x - expected.origin!.x)).toBeLessThan(3);
  expect(Math.abs(framed.origin!.y - expected.origin!.y)).toBeLessThan(3);
});

test('3. index des zones en 503 : le message, puis « Réessayer » affiche les stations', async ({ page }) => {
  const host = await outage(page, /\/data\/dept-bbox\.json/);
  await page.goto('/');
  await searchBayonne(page);
  const error = mapStatusChip(page, 'viewportError');
  await expect(error).toContainText(ZONE_ERROR);
  host.down = false;
  await retry(error);
  await expect(error).toBeHidden();
  await expect(stationMarkers(page).first()).toBeAttached();
});

test('4. fiche en 503 : ni « introuvable » ni page vide, puis « Réessayer » affiche la station', async ({ page }) => {
  const host = await outage(page, ALL_STATIONS);
  await page.goto(`/#/station/${PARIS.id}`);
  const error = page.getByRole('alert').filter({ hasText: ZONE_ERROR });
  await expect(error).toBeVisible();
  await expect(page.getByText('Station introuvable.')).toHaveCount(0);
  host.down = false;
  await retry(error);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(PARIS.brand ?? `${PARIS.id}`);
  await expect(error).toHaveCount(0);
});

test('5. historique en 503 : la fiche reste, le graphique dit qu’il manque, « Réessayer » le ramène', async ({ page }) => {
  const host = await outage(page, /\/data\/history\/[^/]+\.json/);
  await page.goto(`/#/station/${PARIS.id}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(PARIS.brand ?? `${PARIS.id}`);
  const error = page.getByRole('alert').filter({ hasText: 'Historique indisponible pour le moment.' });
  await expect(error).toBeVisible();
  await expect(page.getByText(/Un seul relevé/)).toHaveCount(0);
  host.down = false;
  await retry(error);
  await expect(error).toHaveCount(0);
});

test('6. 503 après un chargement réussi : les épingles restent, « derniers prix connus », « Réessayer » l’efface', async ({ page }) => {
  const host = await outage(page, ALL_STATIONS, false);
  await page.goto('/');
  await searchBayonne(page);
  await expect(stationMarkers(page).first()).toBeAttached();
  await dragTo(page, LOCAL.lat, LOCAL.lng);
  await zoomTo(page, 15);
  await expect(pin(page, LOCAL)).toBeInViewport();

  host.down = true;
  // Network back after a dead zone: the app reads its files again.
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  const stale = mapStatusChip(page, 'stalePrices');
  await expect(stale).toContainText(LAST_KNOWN);
  await expect(pin(page, LOCAL)).toBeInViewport();
  await expect(mapStatusChip(page, 'viewportError')).toHaveCount(0);

  host.down = false;
  await retry(stale);
  await expect(stale).toBeHidden();
  await expect(pin(page, LOCAL)).toBeInViewport();
});

test('7. fichiers réellement absents (404) : zone sans station, aucun message d’échec', async ({ page }) => {
  const absent: string[] = [];
  await page.route(ALL_STATIONS, (route) => {
    absent.push(route.request().url());
    return route.fulfill({ status: 404, contentType: 'text/html', body: 'Not Found' });
  });
  await page.goto('/');
  await searchBayonne(page);
  await expect(page.getByText(/^Aucune station dans un rayon de/).first()).toBeAttached();
  await settledState(page);
  expect(absent.length).toBeGreaterThan(0);
  await expect(mapStatusChip(page, 'viewportError')).toHaveCount(0);
  await expect(mapStatusChip(page, 'stalePrices')).toHaveCount(0);
});

test('8. favoris en 503 : le message à la place de « Chargement », puis « Réessayer » affiche le favori', async ({ page }) => {
  await page.addInitScript((id) => localStorage.setItem('fuelfinder-favorites-v1', JSON.stringify([id])), LOCAL.id);
  const host = await outage(page, ALL_STATIONS);
  await page.goto('/');
  await searchBayonne(page);
  await expect(mapStatusChip(page, 'viewportError')).toBeVisible();
  await page.evaluate(() => { window.location.hash = '#/favoris'; });
  const error = page.getByRole('alert').filter({ hasText: ZONE_ERROR });
  await expect(error).toBeVisible();
  await expect(page.getByText(/^Chargement des favoris/)).toHaveCount(0);
  host.down = false;
  await retry(error);
  await expect(error).toHaveCount(0);
  await expect(page.getByRole('main').getByText(LOCAL.brand ?? `${LOCAL.id}`).first()).toBeVisible();
});

test('9. bornes en 503 : « Bornes indisponibles », puis « Réessayer » affiche la borne', async ({ page }) => {
  const now = '2026-12-24T10:00:00.000Z';
  await stubReadings(page, {
    now,
    meta: { lastUpdate: now, generatedAt: now, countries: {} },
    chargers: [{ id: 'FR-TEST-1', lat: BAYONNE.lat + 0.004, lng: BAYONNE.lng + 0.004, name: 'Borne de test', city: 'Bayonne', kw: 150, n: 4 }],
  });
  const host = await outage(page, /\/data\/ev\/FR\//);
  await page.goto('/');
  await searchBayonne(page);
  await page.getByRole('group', { name: 'Mode de la carte' }).filter({ visible: true }).getByRole('button', { name: 'Bornes' }).click();
  const error = page.getByRole('alert').filter({ hasText: 'Bornes indisponibles pour le moment', visible: true });
  await expect(error).toBeVisible();
  host.down = false;
  await retry(error);
  await expect(error).toHaveCount(0);
  await expect(page.locator('.ev-pin')).toBeInViewport();
});

test('10. favori affiché depuis une copie : l’avertissement et le focus restent pendant un « Réessayer » lent, sans demande en double', async ({ page }) => {
  await page.addInitScript((id) => localStorage.setItem('fuelfinder-favorites-v1', JSON.stringify([id])), LOCAL.id);
  const FILES = /\/data\/(departments\/[^/]+|meta)\.json/;
  let down = false;
  const refused: string[] = [];
  await page.route(FILES, async (route) => {
    if (!down) return route.fallback();
    refused.push(new URL(route.request().url()).pathname);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    return route.fulfill({ status: 503, contentType: 'text/html', body: '<h1>Service Unavailable</h1>' });
  });
  await page.goto('/');
  await searchBayonne(page);
  await expect(stationMarkers(page).first()).toBeAttached();
  await page.evaluate(() => { window.location.hash = '#/favoris'; });
  const card = page.getByRole('main').getByRole('article');
  await expect(card).toHaveCount(1);

  down = true;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  const stale = page.getByRole('status').filter({ hasText: LAST_KNOWN });
  await expect(stale).toBeVisible();
  const button = stale.getByRole('button', { name: 'Réessayer' });
  await expect(button).not.toHaveAttribute('aria-disabled');

  refused.length = 0;
  await button.click();
  // Old prices on screen are never left without their warning, not even while asking again.
  await expect(button).toHaveAttribute('aria-disabled', 'true');
  await expect(card).toHaveCount(1);
  await expect(button).not.toHaveAttribute('aria-disabled');
  // The same button from start to end: a notice taken away and put back would lose the focus.
  await expect(button).toBeFocused();
  await page.waitForTimeout(500); // a second round of requests would start right after the first
  expect(refused.filter((p) => p.endsWith('/64.json'))).toHaveLength(1);
  expect(refused.filter((p) => p.endsWith('/meta.json')), '« Réessayer » redemande aussi meta.json (D4)').toHaveLength(1);

  down = false;
  await button.click();
  await expect(stale).toHaveCount(0);
  await expect(card).toHaveCount(1);
});
