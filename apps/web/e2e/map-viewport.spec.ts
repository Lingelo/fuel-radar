import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { BAYONNE, searchBayonne, stubExternalHosts } from './stubs.ts';
import { dragTo, mapStatusChip, settledState, stationMarkers, viewBoundsAt, zoomTo } from './map.ts';
import { viewportPlan } from '../src/lib/viewportStations.ts';

/*
 * The map reloads its stations when it is moved (SPEC D2, S8). Real data
 * files of the repository; no assertion depends on an exact station count,
 * and the Spanish station is picked from ES-20.json at run time (the robot
 * rewrites those files).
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

const km = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
};

/** The Spanish station (Gipuzkoa) nearest to Bayonne selling diesel, the default fuel: Irun, ~28 km. */
const SPAIN: StationRow = (readJson('departments/ES-20.json') as StationRow[])
  .filter((s) => s.fuels.Gazole && km(BAYONNE, s) > 15)
  .sort((a, b) => km(BAYONNE, a) - km(BAYONNE, b))[0];
const DEPT_INDEX = readJson('dept-bbox.json');

const ES_FILE = /\/data\/departments\/ES-[^/]+\.json/;
/** Zoom of the starting view: Bayonne and its radius, Spain off-screen (no Spanish file in view). */
const START_ZOOM = 12;

/** Bayonne searched, its stations shown, the map settled at START_ZOOM. */
async function openBayonne(page: Page) {
  await page.goto('/');
  await searchBayonne(page);
  await expect(stationMarkers(page).first()).toBeAttached();
  await expect(mapStatusChip(page, 'loading')).toBeHidden();
  await settledState(page); // search fly-to and framing of the nearest stations done
  await zoomTo(page, START_ZOOM);
}

const spainPin = (page: Page) => page.locator(`[data-station-id="${SPAIN.id}"]`);

/** Bayonne, then a mouse drag to the Spanish station, then zoom 15 (no clustering). */
async function goToSpain(page: Page) {
  await openBayonne(page);
  await dragTo(page, SPAIN.lat, SPAIN.lng);
  await zoomTo(page, 15);
  await expect(spainPin(page)).toBeInViewport();
}

test.beforeEach(async ({ page }) => {
  await stubExternalHosts(page);
});

test('0. la station espagnole du test est hors du rayon de 10 km', () => {
  expect(SPAIN, 'ES-20.json contient une station au gazole').toBeTruthy();
  expect(km(BAYONNE, SPAIN)).toBeGreaterThan(15);
});

test('1. recherche « Bayonne » : des épingles apparaissent', async ({ page }) => {
  await page.goto('/');
  await searchBayonne(page);
  await expect(stationMarkers(page).first()).toBeAttached();
  await expect.poll(() => stationMarkers(page).count()).toBeGreaterThan(0);
});

test('2. glisser la carte vers l’Espagne : un fichier ES se charge et l’épingle espagnole apparaît', async ({ page }) => {
  const spanish: string[] = [];
  page.on('request', (r) => {
    if (ES_FILE.test(r.url())) spanish.push(r.url());
  });
  await openBayonne(page);
  // The radius around Bayonne never needs a Spanish file: only the drag can load one.
  expect(spanish).toEqual([]);
  const esRequest = page.waitForRequest(ES_FILE);
  await dragTo(page, SPAIN.lat, SPAIN.lng);
  await esRequest;
  await zoomTo(page, 15);
  await expect(spainPin(page)).toBeInViewport();
  // The list stays on the radius around Bayonne (SPEC R1): the searched position did not move.
  await expect(page.getByPlaceholder('Ville ou code postal').filter({ visible: true })).toHaveValue('64100 Bayonne');
});

test('3. réponse espagnole lente : « Chargement des stations… » pendant le chargement, puis disparaît', async ({ page }) => {
  await page.route(ES_FILE, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.fallback();
  });
  await openBayonne(page);
  const loading = mapStatusChip(page, 'loading');
  await expect(loading).toBeHidden();
  const shown = loading.waitFor({ state: 'visible', timeout: 20_000 });
  await dragTo(page, SPAIN.lat, SPAIN.lng);
  await shown;
  await expect(loading).toHaveText('Chargement des stations…');
  await expect(loading).toBeHidden({ timeout: 15_000 });
  await zoomTo(page, 15);
  await expect(spainPin(page)).toBeInViewport();
});

test('4. échec réseau sur l’Espagne : message clair et « Réessayer », qui recharge une fois le réseau revenu', async ({ page }) => {
  let offline = true;
  await page.route(ES_FILE, (route) => (offline ? route.abort('internetdisconnected') : route.fallback()));
  await openBayonne(page);
  await dragTo(page, SPAIN.lat, SPAIN.lng);
  const error = mapStatusChip(page, 'viewportError');
  await expect(error).toBeVisible();
  await expect(error).toHaveAttribute('role', 'alert');
  await expect(error).toContainText('Impossible de charger les stations de cette zone.');
  await expect(spainPin(page)).toHaveCount(0);

  offline = false;
  const reloaded = page.waitForResponse((r) => ES_FILE.test(r.url()) && r.status() === 200);
  await error.getByRole('button', { name: 'Réessayer' }).click();
  await reloaded;
  await expect(error).toBeHidden();
  await zoomTo(page, 15);
  await expect(spainPin(page)).toBeInViewport();
});

test('5. dézoomer jusqu’au seuil : « Zoomez pour afficher les stations », les épingles restent ; rezoomer les recharge', async ({ page }) => {
  await goToSpain(page);
  const state = await settledState(page);
  // First zoom level, going out, at which the view covers more than 12 files (computed on the real index).
  let tooWideZoom = 14;
  while (viewportPlan(DEPT_INDEX, viewBoundsAt(SPAIN.lat, SPAIN.lng, tooWideZoom, state.width, state.height)).kind !== 'tooWide') {
    tooWideZoom -= 1;
  }
  await zoomTo(page, tooWideZoom + 1);
  await expect(mapStatusChip(page, 'tooWide')).toBeHidden();

  await zoomTo(page, tooWideZoom);
  await expect(mapStatusChip(page, 'tooWide')).toBeVisible();
  await expect(mapStatusChip(page, 'tooWide')).toContainText('Zoomez pour afficher les stations');
  await expect.poll(() => stationMarkers(page).count(), { message: 'les épingles déjà chargées restent' }).toBeGreaterThan(0);

  await zoomTo(page, 15);
  await expect(mapStatusChip(page, 'tooWide')).toBeHidden();
  await expect(spainPin(page)).toBeInViewport();
});

test('7. mode Bornes : déplacer la carte ne charge aucun fichier de stations (SPEC A11)', async ({ page }) => {
  const stationFiles: string[] = [];
  await openBayonne(page);
  await page.getByRole('group', { name: 'Mode de la carte' }).filter({ visible: true }).getByRole('button', { name: 'Bornes' }).click();
  await settledState(page);
  page.on('request', (r) => {
    if (/\/data\/departments\//.test(r.url())) stationFiles.push(r.url());
  });
  await dragTo(page, SPAIN.lat, SPAIN.lng);
  await settledState(page); // > the 350 ms settle delay of a view load
  expect(stationFiles).toEqual([]);
});

test('6. la fiche d’une épingle espagnole hors rayon s’ouvre', async ({ page }) => {
  await goToSpain(page);
  await spainPin(page).click();
  const popover = page.getByRole('dialog');
  await expect(popover).toBeVisible();
  await popover.getByRole('button', { name: 'Plus de détails' }).click();
  await expect(page).toHaveURL(new RegExp(`#/station/${SPAIN.id}$`));
  await expect(page.getByText('Station introuvable.')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(SPAIN.brand ?? `${SPAIN.id}`);
  await expect(page.getByText('Historique 30 jours (Gazole)')).toBeVisible();
});
