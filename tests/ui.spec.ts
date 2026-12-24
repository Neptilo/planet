import { test, expect } from '@playwright/test';
import { openGame, pageErrors, readScene } from './helpers.js';

test.afterEach(async ({ page }) => {
  expect(pageErrors.get(page) ?? [], 'uncaught page errors').toEqual([]);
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
