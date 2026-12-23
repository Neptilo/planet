import { test, expect, type Page } from '@playwright/test';
import {
  type BlockNode, type ClientGame, type ClientPlanet, type ClientScene, type ClientView,
  ignoreServerStateUpdates, openGame, pageErrors,
} from './helpers.js';

test.afterEach(async ({ page }) => {
  expect(pageErrors.get(page) ?? [], 'uncaught page errors').toEqual([]);
});

// Number of terrain block nodes that stay refined (have children) even though
// they lie further from the player than their unload distance.
async function countFarRefinedNodes(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const sceneUrl: string = '/js/scene/Scene.js';
    const gameUrl: string = '/js/Game.js';
    const geomUrl: string = '/js/Geom.js';
    const { Scene } = await import(sceneUrl) as { Scene: ClientScene };
    const { Game } = await import(gameUrl) as {
      Game: {
        getSquareUvFromSphericalPosition(theta: number, phi: number, planet: ClientPlanet):
          { uv: number[]; square: number[] };
      };
    };
    const { Geom } = await import(geomUrl) as {
      Geom: { getBoundsQuarter(bounds: number[], quarterInd: number): number[]; };
    };
    const planet = Scene.planet!;
    const player = Scene.player!;
    const visitor = planet.terrainVisitor;
    const bps = planet.blocksPerSide;
    const squareUv = Game.getSquareUvFromSphericalPosition(
      player.sphericalPosition.theta, player.sphericalPosition.phi, planet);

    const blockBounds = (id: number) => {
      const j = id % bps;
      let rest = (id - j) / bps;
      const i = rest % bps;
      rest = (rest - i) / bps;
      const jSquare = rest % 2;
      const iSquare = (rest - jSquare) / 2;
      return {
        bounds: [i / bps, j / bps, (i + 1) / bps, (j + 1) / bps],
        square: [iSquare, jSquare],
      };
    };

    let farRefined = 0;
    const visit = (node: BlockNode, depth: number, square: number[], bounds: number[]) => {
      const d = planet.uvToBoundsDistance(squareUv.uv, squareUv.square, bounds, square);
      const unloadDist = visitor.loadDist * (1 - depth / (1 + visitor.depthMax))
        + visitor.unloadOffset;
      const childKeys = Object.keys(node.subBlocks);
      if (d > unloadDist && childKeys.length > 0)
        farRefined++;
      for (const key of childKeys)
        visit(node.subBlocks[Number(key)]!, depth + 1, square, Geom.getBoundsQuarter(bounds, Number(key)));
    };

    for (const key in planet.blocks) {
      const id = Number(key);
      const { bounds, square } = blockBounds(id);
      visit(planet.blocks[id], 0, square, bounds);
    }
    return farRefined;
  });
}

async function readGeometryCount(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const viewUrl: string = '/js/View.js';
    const { view } = await import(viewUrl) as { view: ClientView };
    return view.renderer!.info.memory.geometries;
  });
}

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

test('terrain blocks far from the player are not left refined', async ({ page }) => {
  await ignoreServerStateUpdates(page);
  await openGame(page);
  const positions = [
    { theta: 0.8, phi: 1.0 },
    { theta: 1.0, phi: 1.5 },
    { theta: 1.2, phi: 2.0 },
    { theta: 1.4, phi: 2.5 },
    { theta: 1.6, phi: 3.0 },
    { theta: 1.8, phi: 3.5 },
  ];
  for (const position of positions) {
    await page.evaluate(async ({ theta, phi }) => {
      const sceneUrl: string = '/js/scene/Scene.js';
      const { Scene } = await import(sceneUrl) as { Scene: ClientScene };
      Scene.player!.sphericalPosition.theta = theta;
      Scene.player!.sphericalPosition.phi = phi;
    }, position);
    await expect.poll(() => countFarRefinedNodes(page), { timeout: 15_000 }).toBe(0);
  }
});

// Moving the player back and forth over the same regions must reuse the GPU
// geometries instead of accumulating a new set per trip.
test('moving back and forth does not accumulate block geometries', async ({ page }) => {
  await ignoreServerStateUpdates(page);
  await openGame(page);
  const home = { theta: Math.PI / 2, phi: Math.PI / 2 };
  const away = { theta: 1.8, phi: 3.5 };
  await waitForTerrainTasks(page);

  await movePlayerTo(page, away.theta, away.phi);
  await movePlayerTo(page, home.theta, home.phi);
  await movePlayerTo(page, away.theta, away.phi);
  const settled = await readGeometryCount(page);

  await movePlayerTo(page, home.theta, home.phi);
  await movePlayerTo(page, away.theta, away.phi);
  const afterAnotherTrip = await readGeometryCount(page);

  expect(afterAnotherTrip).toBe(settled);
});
