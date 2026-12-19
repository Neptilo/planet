import { test, expect, type Page } from '@playwright/test';

type PlayerSnapshot = {
  theta: number;
  phi: number;
  bearing: number;
  altitude: number;
  groundAltitude: number;
  balloonText: string;
  hasBalloon: boolean;
};

type SceneSnapshot = {
  ready: boolean;
  blocks: number;
  characters: number;
  player: PlayerSnapshot | null;
};

type JumpSample = {
  maxAirHeight: number;
};

type BlockNode = {
  subBlocks: { [index: number]: BlockNode | undefined };
  name: string;
};

type ClientPlanet = {
  blocksPerSide: number;
  blocks: { [id: number]: BlockNode };
  terrainVisitor: { loadDist: number; unloadOffset: number; depthMax: number };
  uvToBoundsDistance(uv: number[], square0: number[], bounds: number[], square: number[]): number;
};

type ClientScene = {
  player: {
    sphericalPosition: { theta: number; phi: number };
    bearing: number;
    altitude: number;
    groundAltitude: number;
    balloonText: string;
    balloonModel: unknown;
  } | null;
  objects: Record<string, unknown> | null;
  planet: ClientPlanet | null;
};

const pageErrors = new WeakMap<Page, string[]>();

async function readScene(page: Page): Promise<SceneSnapshot> {
  return page.evaluate(async () => {
    const sceneUrl: string = '/js/scene/Scene.js';
    const { Scene } = await import(sceneUrl) as { Scene: ClientScene };
    const p = Scene.player;
    return {
      ready: !!p && !!Scene.objects,
      blocks: Scene.planet ? Object.keys(Scene.planet.blocks).length : 0,
      characters: Scene.objects ? Object.keys(Scene.objects).length : 0,
      player: p ? {
        theta: p.sphericalPosition.theta,
        phi: p.sphericalPosition.phi,
        bearing: p.bearing,
        altitude: p.altitude,
        groundAltitude: p.groundAltitude,
        balloonText: p.balloonText,
        hasBalloon: !!p.balloonModel,
      } : null,
    };
  });
}

async function openGame(page: Page) {
  const errors: string[] = [];
  pageErrors.set(page, errors);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await expect.poll(async () => {
    const scene = await readScene(page);
    return scene.ready && scene.blocks > 0;
  }, { timeout: 15_000 }).toBe(true);
  return page;
}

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
    const { View } = await import(viewUrl) as { View: { camera: { distance: number } | null } };
    return View.camera!.distance;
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

test('terrain blocks far from the player are not left refined', async ({ page }) => {
  // ignore server position updates so the browser-side moves below stick
  await page.addInitScript(() => {
    const NativeWebSocket = window.WebSocket;
    window.WebSocket = function (url: string | URL, protocols?: string | string[]) {
      const ws = new NativeWebSocket(url, protocols);
      Object.defineProperty(ws, 'onmessage', {
        set(fn: ((ev: MessageEvent) => void) | null) {
          ws.addEventListener('message', ev => {
            if (fn && !String(ev.data).includes('"updateState"'))
              fn(ev);
          });
        },
        get() { return null; },
      });
      return ws;
    } as unknown as typeof WebSocket;
    window.WebSocket.prototype = NativeWebSocket.prototype;
  });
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
