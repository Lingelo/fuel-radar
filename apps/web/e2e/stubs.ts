import type { Page } from '@playwright/test';

/** Bayonne town hall, as the BAN (api-adresse) returns it. */
export const BAYONNE = { lat: 43.4929, lng: -1.4748 };

// 1×1 transparent PNG: every map tile.
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

const BAN_BAYONNE = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [BAYONNE.lng, BAYONNE.lat] },
      properties: {
        label: 'Bayonne',
        name: 'Bayonne',
        postcode: '64100',
        city: 'Bayonne',
        citycode: '64102',
        context: '64, Pyrénées-Atlantiques, Nouvelle-Aquitaine',
        type: 'municipality',
        score: 0.97,
        population: 51411,
      },
    },
  ],
};

/**
 * No real network in the tests: everything off localhost is aborted first,
 * then the hosts the app talks to are stubbed on top (Playwright tries the
 * most recently registered route first). Data files (`/data/...`) are the
 * repository's own, served by Vite.
 */
export async function stubExternalHosts(page: Page): Promise<void> {
  await page.route(
    (url) => url.hostname !== 'localhost' && url.hostname !== '127.0.0.1',
    (route) => route.abort('blockedbyclient'),
  );
  // Map tiles (CARTO without a key, MapTiler with one).
  await page.route(/basemaps\.cartocdn\.com|api\.maptiler\.com|tile\.openstreetmap\.org/, (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: PNG_1X1 }),
  );
  // Geocoding: the BAN knows Bayonne, photon (ES/PT) has nothing for it.
  await page.route('https://api-adresse.data.gouv.fr/search/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(BAN_BAYONNE) }),
  );
  await page.route('https://api-adresse.data.gouv.fr/reverse/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ features: [] }) }),
  );
  await page.route('https://photon.komoot.io/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ features: [] }) }),
  );
  // Routing is never asked for here: refused if it were.
  await page.route('https://router.project-osrm.org/**', (route) => route.abort('blockedbyclient'));
}

export interface Readings {
  /** The device's clock at load; it then runs normally (Leaflet's animations need it to). */
  now: string;
  /** public/data/meta.json */
  meta: unknown;
  /** The only stations around, served as the file of Bayonne's department. */
  stations?: unknown[];
  /** The only chargers around, served as one French tile. */
  chargers?: unknown[];
}

/**
 * Simulated readings: the repository's own files carry neither a date per
 * country nor any charger (both are generated at deployment), so nothing there
 * can show a reading's time. Call it before `page.goto`.
 */
export async function stubReadings(page: Page, { now, meta, stations = [], chargers = [] }: Readings): Promise<void> {
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await page.clock.install({ time: new Date(now) });
  await page.route(/\/data\/meta\.json/, (route) => route.fulfill(json(meta)));
  await page.route(/\/data\/departments\//, (route) => route.fulfill(json(/\/64\.json/.test(route.request().url()) ? stations : [])));
  await page.route(/\/data\/ev\/meta\.json/, (route) =>
    route.fulfill(
      json({
        version: 1,
        generatedAt: now,
        countries: {
          FR: {
            country: 'FR',
            status: 'ok',
            lastUpdate: now,
            availabilityAt: now,
            source: { name: 'IRVE', url: 'https://transport.data.gouv.fr', licence: 'Licence Ouverte 2.0', licenceUrl: 'https://www.etalab.gouv.fr' },
            tiles: { '43_-2': [43.2, 43.8, -1.9, -1.1] },
          },
        },
      }),
    ),
  );
  await page.route(/\/data\/ev\/FR\//, (route) => route.fulfill(json(chargers)));
}

/** Types « Bayonne » in the visible search field and picks the result. */
export async function searchBayonne(page: Page): Promise<void> {
  const input = page.getByPlaceholder('Ville ou code postal').filter({ visible: true });
  await input.fill('Bayonne');
  await page.getByText('Bayonne', { exact: true }).filter({ visible: true }).first().click();
}
