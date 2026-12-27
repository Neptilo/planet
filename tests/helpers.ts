import { expect, type Page } from '@playwright/test';

export type PlayerSnapshot = {
  theta: number;
  phi: number;
  bearing: number;
  altitude: number;
  groundAltitude: number;
  balloonText: string;
  hasBalloon: boolean;
};

export type SceneSnapshot = {
  ready: boolean;
  blocks: number;
  characters: number;
  player: PlayerSnapshot | null;
};

export type CharacterPosition = { theta: number; phi: number };

// angle between two positions on the planet sphere
export function angularDistance(a: CharacterPosition, b: CharacterPosition) {
  const dot = Math.sin(a.theta) * Math.sin(b.theta) * Math.cos(a.phi - b.phi)
    + Math.cos(a.theta) * Math.cos(b.theta);
  return Math.acos(Math.min(1, Math.max(-1, dot)));
}

export type BlockNode = {
  subBlocks: { [index: number]: BlockNode | undefined };
  name: string;
};

export type ClientPlanet = {
  radius: number;
  blocksPerSide: number;
  blocks: { [id: number]: BlockNode };
  terrainVisitor: { loadDist: number; unloadOffset: number; depthMax: number };
  uvToBoundsDistance(uv: number[], square0: number[], bounds: number[], square: number[]): number;
};

export type ClientScene = {
  player: {
    sphericalPosition: { theta: number; phi: number };
    bearing: number;
    altitude: number;
    groundAltitude: number;
    balloonText: string;
    balloonModel: unknown;
  } | null;
  objects: Record<string, { sphericalPosition: { theta: number; phi: number } }> | null;
  planet: ClientPlanet | null;
};

export type ClientView = {
  renderer: { info: { memory: { geometries: number } } } | null;
};

export type ClientGame = {
  taskList: unknown[];
};

export const pageErrors = new WeakMap<Page, string[]>();

// Hook the page's WebSocket to count updateState messages and, when ignore is
// set, drop them before the application's onmessage handler sees them.
async function hookStateUpdates(page: Page, ignore: boolean) {
  await page.addInitScript((ignoreUpdates: boolean) => {
    const counter = { count: 0 };
    (window as unknown as { stateUpdateCounter: typeof counter }).stateUpdateCounter = counter;
    const NativeWebSocket = window.WebSocket;
    window.WebSocket = function (url: string | URL, protocols?: string | string[]) {
      const ws = new NativeWebSocket(url, protocols);
      // registered before the application assigns onmessage, so it runs first
      ws.addEventListener('message', ev => {
        if (!String(ev.data).includes('"updateState"'))
          return;
        counter.count++;
        if (ignoreUpdates)
          ev.stopImmediatePropagation();
      });
      return ws;
    } as unknown as typeof WebSocket;
    window.WebSocket.prototype = NativeWebSocket.prototype;
  }, ignore);
}

// Ignore server position updates so browser-side moves stick.
export function ignoreServerStateUpdates(page: Page) {
  return hookStateUpdates(page, true);
}

// Count updateState messages received by the page's WebSocket.
export function countStateUpdates(page: Page) {
  return hookStateUpdates(page, false);
}

export async function readStateUpdateCount(page: Page): Promise<number> {
  return page.evaluate(() =>
    (window as unknown as { stateUpdateCounter: { count: number } }).stateUpdateCounter.count);
}

export async function readScene(page: Page): Promise<SceneSnapshot> {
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

export async function readOtherCharacterPosition(page: Page): Promise<CharacterPosition | null> {
  return page.evaluate(async () => {
    const sceneUrl: string = '/js/scene/Scene.js';
    const networkUrl: string = '/js/Network.js';
    const { Scene } = await import(sceneUrl) as { Scene: ClientScene };
    const { Network } = await import(networkUrl) as { Network: { clientId: number } };
    const other = Object.entries(Scene.objects ?? {})
      .find(([id]) => id !== String(Network.clientId))?.[1];
    return other ? { theta: other.sphericalPosition.theta, phi: other.sphericalPosition.phi } : null;
  });
}

export async function openGame(page: Page) {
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

export async function waitForTerrainTasks(page: Page) {
  await expect.poll(() => page.evaluate(async () => {
    const gameUrl: string = '/js/Game.js';
    const { Game } = await import(gameUrl) as { Game: ClientGame };
    return Game.taskList.length;
  }), { timeout: 20_000 }).toBe(0);
  // let the frame that follows the last task render its new blocks
  await page.waitForTimeout(2000);
}

export async function movePlayerTo(page: Page, theta: number, phi: number) {
  await page.evaluate(async ({ theta, phi }) => {
    const sceneUrl: string = '/js/scene/Scene.js';
    const { Scene } = await import(sceneUrl) as { Scene: ClientScene };
    Scene.player!.sphericalPosition.theta = theta;
    Scene.player!.sphericalPosition.phi = phi;
  }, { theta, phi });
  await waitForTerrainTasks(page);
}
