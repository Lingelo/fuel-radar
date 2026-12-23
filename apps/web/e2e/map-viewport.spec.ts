import { expect, test } from '@playwright/test';
import { searchBayonne, stubExternalHosts } from './stubs.ts';

/*
 * The map reloads its stations when it is moved (SPEC D2, S8). Real data
 * files of the repository; assertions never depend on an exact station count
 * (the robot rewrites those files).
 */

test.beforeEach(async ({ page }) => {
  await stubExternalHosts(page);
});

test('1. recherche « Bayonne » : des épingles apparaissent', async ({ page }) => {
  await page.goto('/');
  await searchBayonne(page);
  // The user marker is one icon; stations (pins or clusters) are the others.
  await expect
    .poll(() => page.locator('.leaflet-marker-pane .leaflet-marker-icon').count())
    .toBeGreaterThan(1);
});
