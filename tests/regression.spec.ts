import { test, expect } from '@playwright/test';
import {
  type ClientScene, type PlayerSnapshot, openGame, pageErrors, readScene,
} from './helpers.js';

type JumpSample = {
  maxAirHeight: number;
};

// angle between two positions on the planet sphere
function angularDistance(a: PlayerSnapshot, b: PlayerSnapshot) {
  const dot = Math.sin(a.theta) * Math.sin(b.theta) * Math.cos(a.phi - b.phi)
    + Math.cos(a.theta) * Math.cos(b.theta);
  return Math.acos(Math.min(1, Math.max(-1, dot)));
}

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

test('typing a chat message shows a balloon above the player', async ({ page }) => {
  await openGame(page);
  await page.keyboard.press('Enter');
  await expect(page.locator('input')).toBeVisible();
  await page.keyboard.type('hello world');
  await expect.poll(async () => (await readScene(page)).player!.balloonText).toBe('hello world');
  await expect.poll(async () => (await readScene(page)).player!.hasBalloon).toBe(true);
});

test('mouse wheel zooms the camera in', async ({ page }) => {
  await openGame(page);
  const distance = () => page.evaluate(async () => {
    const viewUrl: string = '/js/View.js';
    const { view } = await import(viewUrl) as { view: { camera: { distance: number } | null } };
    return view.camera!.distance;
  });
  const before = await distance();
  await page.mouse.move(400, 300);
  await page.mouse.wheel(0, 100);
  await expect.poll(distance).toBeLessThan(before);
});

test('a second player joining and leaving is reflected on the first player screen', async ({ page, context }) => {
  await openGame(page);
  const second = await context.newPage();
  await openGame(second);
  await expect.poll(async () => (await readScene(page)).characters).toBe(2);
  await expect.poll(async () => (await readScene(second)).characters).toBe(2);
  await second.close();
  await expect.poll(async () => (await readScene(page)).characters).toBe(1);
  expect(pageErrors.get(second)).toEqual([]);
});
