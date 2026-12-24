import { test, expect } from '@playwright/test';
import {
  type ClientScene, angularDistance, openGame, pageErrors, readScene,
} from './helpers.js';

type JumpSample = {
  maxAirHeight: number;
};

test.afterEach(async ({ page }) => {
  expect(pageErrors.get(page) ?? [], 'uncaught page errors').toEqual([]);
});

test('player moves across the planet while ArrowUp is held', async ({ page }) => {
  await openGame(page);
  const before = (await readScene(page)).player!;
  await page.keyboard.down('ArrowUp');
  await page.waitForTimeout(800);
  await page.keyboard.up('ArrowUp');
  await expect.poll(async () => angularDistance(before, (await readScene(page)).player!))
    .toBeGreaterThan(0.005);
});

test('player turns while ArrowLeft is held', async ({ page }) => {
  await openGame(page);
  const before = (await readScene(page)).player!;
  await page.keyboard.down('ArrowLeft');
  await page.waitForTimeout(500);
  await page.keyboard.up('ArrowLeft');
  await expect.poll(async () => Math.abs((await readScene(page)).player!.bearing - before.bearing))
    .toBeGreaterThan(0.05);
});

test('player jumps with Space and lands back on the ground', async ({ page }) => {
  await openGame(page);
  // A jump lasts about 400 ms, short enough for a round-trip poll to miss it,
  // so record the peak every frame in the page instead.
  await page.evaluate(async () => {
    const sceneUrl: string = '/js/scene/Scene.js';
    const { Scene } = await import(sceneUrl) as { Scene: ClientScene };
    const sample: JumpSample = { maxAirHeight: 0 };
    (window as unknown as { jumpSample: JumpSample }).jumpSample = sample;
    const record = () => {
      const p = Scene.player;
      if (p)
        sample.maxAirHeight = Math.max(sample.maxAirHeight, p.altitude - p.groundAltitude);
      requestAnimationFrame(record);
    };
    requestAnimationFrame(record);
  });
  await page.keyboard.down(' ');
  await page.waitForTimeout(60);
  await page.keyboard.up(' ');
  await expect.poll(async () =>
    (await page.evaluate(() =>
      (window as unknown as { jumpSample: JumpSample }).jumpSample.maxAirHeight))
  ).toBeGreaterThan(0.1);
  await expect.poll(async () => {
    const p = (await readScene(page)).player!;
    return p.altitude - p.groundAltitude;
  }).toBeLessThan(1e-6);
});
