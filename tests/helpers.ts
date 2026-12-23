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

export type BlockNode = {
  subBlocks: { [index: number]: BlockNode | undefined };
  name: string;
};

export type ClientPlanet = {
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
  objects: Record<string, unknown> | null;
  planet: ClientPlanet | null;
};

export type ClientView = {
  renderer: { info: { memory: { geometries: number } } } | null;
};

export type ClientGame = {
  taskList: unknown[];
};

export const pageErrors = new WeakMap<Page, string[]>();

// Ignore server position updates so browser-side moves stick.
export async function ignoreServerStateUpdates(page: Page) {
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
