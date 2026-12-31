import { expect, type Page } from '@playwright/test';
import { BAYONNE } from './stubs.ts';

/*
 * Moving the Leaflet map like a user does: mouse drags and the keyboard
 * zoom keys (both real gestures, SPEC plan « glisser la carte en e2e »). The
 * tests never reach into Leaflet's objects; they read the map from the DOM:
 *   - the zoom level from the tile URLs (…/dark_all/{z}/{x}/{y}.png);
 *   - the pixel position of the searched point from the radius circle.
 * With both, any lat/lng maps to a pixel (Web Mercator), so a drag can bring
 * a given station to the centre of the map.
 */

interface MapState {
  zoom: number;
  /** Pixel position (page) of the searched position; null when its circle is not drawn (far off-screen). */
  origin: { x: number; y: number } | null;
  /** Centre of the map container (page pixels). */
  center: { x: number; y: number };
  width: number;
  height: number;
}

async function readState(page: Page): Promise<MapState | null> {
  return page.evaluate(() => {
    // Leaflet keeps the previous zoom level's tiles until the new ones are
    // in; the current level is the tile container with the highest z-index.
    let zoom: number | null = null;
    let top = -Infinity;
    for (const level of document.querySelectorAll<HTMLElement>('.leaflet-tile-container')) {
      const img = level.querySelector<HTMLImageElement>('img.leaflet-tile');
      const m = img && /dark_all\/(\d+)\//.exec(img.src);
      const z = Number(level.style.zIndex || 0);
      if (m && z > top) {
        top = z;
        zoom = Number(m[1]);
      }
    }
    const container = document.querySelector('.leaflet-container')?.getBoundingClientRect();
    const circle = document.querySelector('.leaflet-overlay-pane path')?.getBoundingClientRect();
    if (zoom === null || !container) return null;
    return {
      zoom,
      // Leaflet draws an off-screen circle as « M0 0 »: no size, no origin.
      origin: circle && circle.width > 0 ? { x: circle.x + circle.width / 2, y: circle.y + circle.height / 2 } : null,
      center: { x: container.x + container.width / 2, y: container.y + container.height / 2 },
      width: container.width,
      height: container.height,
    };
  });
}

/** Waits until the map stops moving (three identical reads, ≥ 500 ms) and returns its state. */
export async function settledState(page: Page): Promise<MapState> {
  const reads: string[] = [];
  let state: MapState | null = null;
  await expect
    .poll(
      async () => {
        state = await readState(page);
        reads.push(JSON.stringify(state));
        const [a, b, c] = reads.slice(-3);
        return state !== null && reads.length >= 3 && a === b && b === c;
      },
      { intervals: [250], timeout: 20_000 },
    )
    .toBe(true)
    .catch((e: Error) => {
      throw new Error(`map never settled; last reads:\n${reads.slice(-4).join('\n')}\n${e.message}`);
    });
  return state!;
}

/** Visible area of a map centred on (lat, lng) at zoom z, w × h pixels. */
export function viewBoundsAt(lat: number, lng: number, z: number, w: number, h: number) {
  const c = worldPx(lat, lng, z);
  const scale = 256 * 2 ** z;
  const latOf = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / scale))) * 180) / Math.PI;
  return {
    south: latOf(c.y + h / 2),
    north: latOf(c.y - h / 2),
    west: lng - (w / 2 / scale) * 360,
    east: lng + (w / 2 / scale) * 360,
  };
}

/** Web Mercator world pixel at zoom z (Leaflet's EPSG:3857, 256 px tiles). */
function worldPx(lat: number, lng: number, z: number) {
  const scale = 256 * 2 ** z;
  const sin = Math.sin((lat * Math.PI) / 180);
  return {
    x: ((lng + 180) / 360) * scale,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale,
  };
}

async function focusMap(page: Page) {
  await page.locator('.leaflet-container').focus();
}

/** Zooms with the keyboard (+/−), one level at a time, until `target`. */
export async function zoomTo(page: Page, target: number): Promise<MapState> {
  let state = await settledState(page);
  while (state.zoom !== target) {
    await focusMap(page);
    await page.keyboard.press(state.zoom < target ? 'NumpadAdd' : 'NumpadSubtract');
    const next = state.zoom + (state.zoom < target ? 1 : -1);
    await expect.poll(async () => (await readState(page))?.zoom, { timeout: 10_000 }).toBe(next);
    state = await settledState(page);
  }
  return state;
}

/** One zoom level in or out with the keyboard, whatever the map shows afterwards. */
export async function zoomStep(page: Page, direction: 'in' | 'out'): Promise<void> {
  await focusMap(page);
  await page.keyboard.press(direction === 'in' ? 'NumpadAdd' : 'NumpadSubtract');
}

/** A mouse drag of the map by (dx, dy) pixels, from the centre of the map. */
async function drag(page: Page, from: { x: number; y: number }, dx: number, dy: number) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 12 });
  // Leaflet throws the map on (inertia) when the button is released within
  // 50 ms of the last move: a short pause makes the drag land exactly.
  await page.waitForTimeout(120);
  await page.mouse.up();
}

/**
 * Drags the map, in several mouse gestures if needed, until (lat, lng) is
 * at the centre of the map. The zoom does not change. Starts from a view
 * where the searched position's circle is drawn (its centre is the anchor).
 */
export async function dragTo(page: Page, lat: number, lng: number): Promise<MapState> {
  const state = await settledState(page);
  if (!state.origin) throw new Error('dragTo: the radius circle must be on screen to anchor the drag');
  const o = worldPx(BAYONNE.lat, BAYONNE.lng, state.zoom);
  const t = worldPx(lat, lng, state.zoom);
  const target = { x: state.origin.x + t.x - o.x, y: state.origin.y + t.y - o.y };
  const dx = state.center.x - target.x;
  const dy = state.center.y - target.y;
  // Gestures short enough to start and end inside the map on a phone.
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx) / (state.width * 0.35), Math.abs(dy) / (state.height * 0.3))));
  for (let i = 0; i < steps; i += 1) {
    await drag(page, state.center, dx / steps, dy / steps);
  }
  return state;
}

/** One mouse drag from the centre of the map, in fractions of its size (dx > 0 = the view goes west). */
export async function dragBy(page: Page, dx: number, dy: number): Promise<void> {
  const state = await settledState(page);
  await drag(page, state.center, dx * state.width, dy * state.height);
}

/** Station markers on the map: single pins or clusters (markercluster groups them below zoom 15). */
export function stationMarkers(page: Page) {
  return page.locator('[data-station-id], [data-station-cluster]');
}

/** The status chip of the map (SPEC A10). */
export function mapStatusChip(page: Page, kind: 'viewportError' | 'stalePrices' | 'loading' | 'welcome' | 'tooWide' | 'noStationsFuel') {
  return page.locator(`[data-map-status="${kind}"]`);
}
