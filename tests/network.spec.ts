import { test, expect } from '@playwright/test';
import {
  angularDistance, countStateUpdates, openGame, pageErrors,
  readOtherCharacterPosition, readScene, readStateUpdateCount,
} from './helpers.js';

test.afterEach(async ({ page }) => {
  expect(pageErrors.get(page) ?? [], 'uncaught page errors').toEqual([]);
});

test('an idle player receives no updateState messages', async ({ page }) => {
  await countStateUpdates(page);
  await openGame(page);
  await page.waitForTimeout(500);
  const settled = await readStateUpdateCount(page);
  await page.waitForTimeout(500);
  expect(await readStateUpdateCount(page)).toBe(settled);
});

test('a moving player receives updateState messages at about frame rate', async ({ page }) => {
  await countStateUpdates(page);
  await openGame(page);
  await page.keyboard.down('ArrowUp');
  await page.waitForTimeout(200);
  const before = await readStateUpdateCount(page);
  await page.waitForTimeout(1000);
  const rate = await readStateUpdateCount(page) - before;
  await page.keyboard.up('ArrowUp');
  expect(rate).toBeGreaterThanOrEqual(30);
  expect(rate).toBeLessThanOrEqual(75);
});

test('a second player movement is reflected on the first player screen', async ({ page, context }) => {
  await openGame(page);
  const second = await context.newPage();
  await openGame(second);
  await expect.poll(() => readOtherCharacterPosition(page)).not.toBeNull();
  const before = (await readOtherCharacterPosition(page))!;
  await second.keyboard.down('ArrowUp');
  await expect.poll(async () => {
    const after = await readOtherCharacterPosition(page);
    return after ? angularDistance(before, after) : 0;
  }).toBeGreaterThan(0.005);
  await second.keyboard.up('ArrowUp');
  await second.close();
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
