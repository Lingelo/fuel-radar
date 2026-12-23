import { expect, test, type Locator, type Page } from '@playwright/test';
import { BAYONNE, searchBayonne, stubExternalHosts, stubReadings } from './stubs.ts';
import { settledState } from './map.ts';

/*
 * The exact time of a reading, the price-first header, the unit and the source,
 * as a driver sees them (SPEC S9). Simulated data, in summer: in winter Lisbon
 * is on UTC, and a forgotten time zone would go unnoticed. The device is in
 * Paris (playwright.config.ts).
 */

/** 14 July 2026: 15:05 in Paris and Madrid, 14:05 in Portugal. */
const NOW = '2026-07-14T13:05:00Z';
const META = {
  lastUpdate: '2026-07-14T11:00:00Z',
  countries: {
    FR: { lastUpdate: '2026-07-14T12:05:00Z', stations: 9000, status: 'ok', feed: { id: 'donnees.roulez-eco.fr', official: true } },
    ES: { lastUpdate: '2026-07-14T11:00:00Z', stations: 12000, status: 'ok', feed: { id: 'energia.serviciosmin.gob.es', official: true } },
    PT: { lastUpdate: '2026-07-14T12:05:00Z', stations: 3000, status: 'ok', feed: { id: 'precoscombustiveis.dgeg.gov.pt', official: true } },
  },
};

// A station's country comes from its id: both can stand next to Bayonne.
const at = { lat: BAYONNE.lat + 0.004, lng: BAYONNE.lng + 0.004, addr: 'Rua da Fonte 1', cp: '4960', city: 'Melgaço', h24: true };
const day = (d: string) => ({ Gazole: { p: 1.689, d }, SP95: { p: 1.799, d }, SP98: { p: 1.899, d } });
const PORTUGUESE = { ...at, id: 200_000_001, brand: 'Repsol', fuels: day('2026-07-05') };
const SPANISH = { ...at, id: 100_000_001, brand: 'Repsol', cp: '20301', city: 'Irun', fuels: day('2026-07-14') };
const charger = (t: string) => ({ id: 'FR-TEST-1', lat: at.lat, lng: at.lng, name: 'Borne de test', city: 'Bayonne', kw: 150, n: 4, av: { f: 2, o: 2, x: 0, u: 0, t } });

/** Nothing of the element is cut: neither by its own ellipsis, nor by the card around it. */
async function expectWhole(element: Locator, container: Locator) {
  await expect(element).toBeVisible();
  expect(await element.evaluate((el) => el.scrollWidth - el.clientWidth), 'texte coupé').toBeLessThanOrEqual(0);
  const inner = (await element.boundingBox())!;
  const outer = (await container.boundingBox())!;
  expect(inner.x).toBeGreaterThanOrEqual(outer.x);
  expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width);
}

async function open(page: Page) {
  await page.goto('/');
  await searchBayonne(page);
}

/** The list of stations: always there on desktop, behind a button on a phone once the map has settled. */
async function openList(page: Page) {
  await open(page);
  await expect(page.locator('[data-station-id], [data-station-cluster]').first()).toBeAttached();
  await settledState(page);
  const show = page.getByRole('button', { name: 'Afficher la liste des stations' });
  if (await show.isVisible()) await show.click();
  return (id: number) => page.locator(`[data-station="${id}"]`).filter({ visible: true });
}

async function openPopover(page: Page, id: number) {
  await open(page);
  const pin = page.locator(`[data-station-id="${id}"]`);
  await expect(pin).toBeInViewport();
  await settledState(page); // the search fly-to is over: the pin no longer moves
  await pin.click();
  const popover = page.getByRole('dialog');
  await expect(popover).toBeVisible();
  return popover;
}

test.beforeEach(async ({ page }) => {
  await stubExternalHosts(page);
});

test('1. bulle : « €/L » sur chaque montant, heure du relevé et organisme source, entiers', async ({ page }) => {
  await stubReadings(page, { now: NOW, meta: META, stations: [SPANISH] });
  const popover = await openPopover(page, SPANISH.id);

  for (const amount of ['1,689 €/L', '1,799 €/L', '1,899 €/L']) await expect(popover.getByText(amount, { exact: true })).toBeVisible();
  await expectWhole(popover.getByText('à 13:00 · il y a 2 h', { exact: true }), popover);
  await expectWhole(popover.locator('span', { hasText: /^Gazole1,689 €\/L$/ }), popover);
  // The longest publisher name: it may wrap, never be cut.
  await expectWhole(popover.getByText('Source : Ministère espagnol de la Transition écologique (MITECO)', { exact: true }), popover);
  await expect(popover).not.toContainText('fichier national');
  // The pin keeps its short amount (hors périmètre : ne pas la surcharger).
  await expect(page.locator(`[data-station-id="${SPANISH.id}"]`)).toContainText('1,689 €');
  await expect(page.locator(`[data-station-id="${SPANISH.id}"]`)).not.toContainText('/L');
});

test('2. fiche portugaise au tarif de 9 jours : sa date d’abord, le fichier national ensuite et nommé', async ({ page }) => {
  await stubReadings(page, { now: NOW, meta: META, stations: [PORTUGUESE] });
  const popover = await openPopover(page, PORTUGUESE.id);
  await popover.getByRole('button', { name: 'Plus de détails' }).click();

  const lead = page.getByText('Tarif Gazole mis à jour par la station le 5 juil. · il y a 9 j');
  const file = page.getByText('fichier national récupéré le 14/07/2026 13:05 (heure locale, il y a 1 h)');
  await expect(lead).toBeVisible();
  await expect(file).toBeVisible();
  const [leadBox, fileBox] = [(await lead.boundingBox())!, (await file.boundingBox())!];
  expect(leadBox.y + leadBox.height).toBeLessThanOrEqual(fileBox.y);
  const size = (l: Locator) => l.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(await size(lead), 'la date du tarif est la plus visible').toBeGreaterThan(await size(file));
  // Portugal publishes a day to us: no hour on any price of the screen.
  await expect(page.getByText('5 juil. · il y a 9 j', { exact: true })).toHaveCount(3);
});

test('3. borne : l’heure exacte du relevé', async ({ page }) => {
  await stubReadings(page, { now: NOW, meta: META, chargers: [charger('2026-07-14T12:40:00Z')] });
  await open(page);
  await page.getByRole('group', { name: 'Mode de la carte' }).filter({ visible: true }).getByRole('button', { name: 'Bornes' }).click();
  const pin = page.locator('.ev-pin');
  await expect(pin).toBeInViewport();
  await settledState(page);
  await pin.click();
  const card = page.getByRole('dialog');
  await expect(card.getByText('Relevé à 14:40 · il y a 25 min')).toBeVisible();
});

test('4. liste : prix, « 24h/24 » et heure du relevé tiennent sur la ligne', async ({ page }) => {
  await stubReadings(page, { now: NOW, meta: META, stations: [SPANISH] });
  const row = (await openList(page))(SPANISH.id);
  await expect(row).toContainText('1,689 €/L');
  const priceLine = row.locator('p', { hasText: '€/L' });
  await expectWhole(priceLine, row);
  await expectWhole(row.getByText('24h/24', { exact: true }), row);
  expect((await priceLine.boundingBox())!.height, 'une seule ligne').toBeLessThan(30);
  await expectWhole(row.getByText('à 13:00 · il y a 2 h', { exact: true }), row);
});

test('5. favoris : la date du tarif et sa durée sont entières', async ({ page }) => {
  await stubReadings(page, { now: NOW, meta: META, stations: [SPANISH, { ...PORTUGUESE, lat: BAYONNE.lat - 0.02 }] });
  const rowOf = await openList(page);
  for (const { id } of [SPANISH, PORTUGUESE]) {
    await rowOf(id).getByRole('button', { name: 'Ajouter aux favoris' }).click();
  }
  await page.getByRole('button', { name: 'Favoris', exact: true }).filter({ visible: true }).first().click();
  for (const text of ['Prix relevés à 13:00 · il y a 2 h', 'Mis à jour le 5 juil. · il y a 9 j']) {
    const label = page.getByText(text, { exact: true });
    await expectWhole(label, page.locator('article').filter({ has: label }));
  }
});
