import { test, expect, type Page } from '@playwright/test';
import {
  angularDistance, openGame, pageErrors, readOtherCharacterPosition, readScene,
} from './helpers.js';

test.afterEach(async ({ page }) => {
  expect(pageErrors.get(page) ?? [], 'uncaught page errors').toEqual([]);
});

// Hold the altitude map so Scene.objects is populated while the view stays unset up.
async function holdViewSetup(page: Page) {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/img/altitude.png', async route => {
    await held;
    await route.continue();
  });
  await page.goto('/');
  return async () => {
    release();
    await expect.poll(async () => (await readViewState(page)).ready).toBe(true);
  };
}

type ViewState = {
  ready: boolean;
  characters: number;
  withModel: number;
};

async function readViewState(page: Page): Promise<ViewState> {
  return page.evaluate(async () => {
    const sceneUrl: string = '/js/scene/Scene.js';
    const viewUrl: string = '/js/View.js';
    const { Scene } = await import(sceneUrl) as {
      Scene: { objects: Record<string, { model: unknown }> | undefined };
    };
    const { view } = await import(viewUrl) as { view: { ready: boolean } };
    const objects = Scene.objects ?? {};
    return {
      ready: view.ready,
      characters: Object.keys(objects).length,
      withModel: Object.values(objects).filter(c => c.model).length,
    };
  });
}

test('loads the world and spawns the player standing on the terrain', async ({ page }) => {
  await openGame(page);
  await expect(page.locator('canvas')).toBeVisible();
  const scene = await readScene(page);
  expect(scene.blocks).toBeGreaterThan(0);
  expect(scene.player!.altitude).toBeCloseTo(scene.player!.groundAltitude, 5);
});

test('a character joining before the view is ready stays in scene data and is shown once the view is set up', async ({ page, context }) => {
  const releaseView = await holdViewSetup(page);
  const second = await context.newPage();
  await openGame(second);
  await expect.poll(async () => (await readViewState(page)).characters).toBe(2);
  const before = await readViewState(page);
  expect(before.ready).toBe(false);

  await releaseView();
  await expect.poll(async () => (await readViewState(page)).withModel).toBe(2);
  await second.close();
});

test('a player movement received before the view is ready updates the scene data', async ({ page, context }) => {
  const releaseView = await holdViewSetup(page);
  const second = await context.newPage();
  await openGame(second);
  await expect.poll(() => readOtherCharacterPosition(page)).not.toBeNull();
  const before = (await readOtherCharacterPosition(page))!;

  await second.keyboard.down('ArrowUp');
  await expect.poll(async () => {
    const after = await readOtherCharacterPosition(page);
    return after ? angularDistance(before, after) : 0;
  }).toBeGreaterThan(0.005);
  expect((await readViewState(page)).ready).toBe(false);
  await second.keyboard.up('ArrowUp');
  await second.close();
  await releaseView();
});
