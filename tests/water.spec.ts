import { test, expect, type Page } from '@playwright/test';
import {
  type ClientGame, type ClientScene, ignoreServerStateUpdates, openGame, pageErrors,
} from './helpers.js';

test.afterEach(async ({ page }) => {
  expect(pageErrors.get(page) ?? [], 'uncaught page errors').toEqual([]);
});

// [5, 6] on square [2, 1] (id 366) lies over sea
const WET_BLOCK = { id: 366, theta: 1.8786834183668883, phi: 2.1293956421384594 };
// [2, 2] on square [0, 0] (id 18) is entirely above sea level
const DRY_BLOCK = { id: 18, theta: 1.9084716342146686, phi: 0.3587706702705722 };

async function waitForTerrainTasks(page: Page) {
  await expect.poll(() => page.evaluate(async () => {
    const gameUrl: string = '/js/Game.js';
    const { Game } = await import(gameUrl) as { Game: ClientGame };
    return Game.taskList.length;
  }), { timeout: 20_000 }).toBe(0);
  // let the frame that follows the last task render its new blocks
  await page.waitForTimeout(2000);
}

async function movePlayerTo(page: Page, theta: number, phi: number) {
  await page.evaluate(async ({ theta, phi }) => {
    const sceneUrl: string = '/js/scene/Scene.js';
    const { Scene } = await import(sceneUrl) as { Scene: ClientScene };
    Scene.player!.sphericalPosition.theta = theta;
    Scene.player!.sphericalPosition.phi = phi;
  }, { theta, phi });
  await waitForTerrainTasks(page);
}

type WaterMeshInfo = { name: string; shown: boolean };

async function readWaterMeshes(page: Page): Promise<WaterMeshInfo[]> {
  return page.evaluate(async () => {
    const viewUrl: string = '/js/View.js';
    const { view } = await import(viewUrl) as {
      view: {
        scene: unknown;
        water: { meshes: Map<string, { name: string; parent: unknown }> };
      };
    };
    const meshes: WaterMeshInfo[] = [];
    view.water.meshes.forEach(mesh =>
      meshes.push({ name: mesh.name, shown: mesh.parent === view.scene }));
    return meshes;
  });
}

async function readMaxWaterRadiusError(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const sceneUrl: string = '/js/scene/Scene.js';
    const viewUrl: string = '/js/View.js';
    const { Scene } = await import(sceneUrl) as { Scene: ClientScene };
    const { view } = await import(viewUrl) as {
      view: {
        scene: unknown;
        water: {
          meshes: Map<string, {
            parent: unknown;
            geometry: { attributes: { position: { array: ArrayLike<number> } } };
          }>;
        };
      };
    };
    const seaRadius = Scene.planet!.radius
      + (Scene.planet as unknown as { seaLevel: number }).seaLevel;
    let maxError = 0;
    view.water.meshes.forEach(mesh => {
      if (mesh.parent !== view.scene) return;
      const position = mesh.geometry.attributes.position.array;
      for (let i = 0; i < position.length; i += 3) {
        const radius = Math.hypot(position[i], position[i + 1], position[i + 2]);
        maxError = Math.max(maxError, Math.abs(radius - seaRadius));
      }
    });
    return maxError;
  });
}

test('a block below sea level shows a water tile at the sea level radius', async ({ page }) => {
  await ignoreServerStateUpdates(page);
  await openGame(page);
  await movePlayerTo(page, WET_BLOCK.theta, WET_BLOCK.phi);
  const shown = (await readWaterMeshes(page)).filter(mesh => mesh.shown);
  expect(shown.length).toBeGreaterThan(0);
  expect(await readMaxWaterRadiusError(page)).toBeLessThan(1e-3);
});

test('a dry block gets no water tile', async ({ page }) => {
  await ignoreServerStateUpdates(page);
  await openGame(page);
  await movePlayerTo(page, DRY_BLOCK.theta, DRY_BLOCK.phi);
  await expect.poll(() => page.evaluate(async (id: number) => {
    const sceneUrl: string = '/js/scene/Scene.js';
    const { Scene } = await import(sceneUrl) as { Scene: ClientScene };
    return !!Scene.planet!.blocks[id];
  }, DRY_BLOCK.id), { timeout: 15_000 }).toBe(true);
  const names = (await readWaterMeshes(page)).map(mesh => mesh.name);
  expect(names.filter(name => name.startsWith(DRY_BLOCK.id + '/'))).toEqual([]);
});

test('a refined block hides its water tile and shows its children\'s', async ({ page }) => {
  await ignoreServerStateUpdates(page);
  await openGame(page);
  await movePlayerTo(page, WET_BLOCK.theta, WET_BLOCK.phi);
  const meshes = await readWaterMeshes(page);
  const parent = meshes.find(mesh => mesh.name === WET_BLOCK.id + '/');
  expect(parent, 'top-level water tile exists').toBeDefined();
  expect(parent!.shown, 'top-level water tile is hidden once refined').toBe(false);
  const shownChildren = meshes.filter(mesh => mesh.shown
    && mesh.name !== WET_BLOCK.id + '/'
    && mesh.name.startsWith(WET_BLOCK.id + '/'));
  expect(shownChildren.length).toBeGreaterThan(0);
});

test('unloading a block releases its water tile', async ({ page }) => {
  await ignoreServerStateUpdates(page);
  await openGame(page);
  await movePlayerTo(page, WET_BLOCK.theta, WET_BLOCK.phi);
  // move to the opposite side of the planet so the wet block unloads
  await movePlayerTo(page, 0.2, 2.19);
  const names = (await readWaterMeshes(page)).map(mesh => mesh.name);
  expect(names.filter(name => name.startsWith(WET_BLOCK.id + '/'))).toEqual([]);
});
