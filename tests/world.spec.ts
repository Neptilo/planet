import { test, expect } from '@playwright/test';
import { openGame, pageErrors, readScene } from './helpers.js';

test.afterEach(async ({ page }) => {
  expect(pageErrors.get(page) ?? [], 'uncaught page errors').toEqual([]);
});

test('loads the world and spawns the player standing on the terrain', async ({ page }) => {
  await openGame(page);
  await expect(page.locator('canvas')).toBeVisible();
  const scene = await readScene(page);
  expect(scene.blocks).toBeGreaterThan(0);
  expect(scene.player!.altitude).toBeCloseTo(scene.player!.groundAltitude, 5);
});
