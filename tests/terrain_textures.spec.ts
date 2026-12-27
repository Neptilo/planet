import { test, expect, type Page } from '@playwright/test';
import {
  type ClientScene, ignoreServerStateUpdates, movePlayerTo, openGame, pageErrors,
} from './helpers.js';

test.afterEach(async ({ page }) => {
  expect(pageErrors.get(page) ?? [], 'uncaught page errors').toEqual([]);
});

// Spots on the day side of the planet, one per terrain type of map.png
const GRASS = { theta: 1.3396368031623134, phi: 1.5875947465184983 };
const FOREST = { theta: 0.9369891045443832, phi: 1.6553939326040192 };
const SAND = { theta: 1.5286301131796511, phi: 1.5503991559764949 };
const SNOW = { theta: 0.2323968346030528, phi: 1.85164966568129 };

type Colour = { r: number; g: number; b: number };

// Mean colour of a square of pixels of the rendered canvas, read back from WebGL.
async function readGroundColour(page: Page, spot: { theta: number; phi: number }):
  Promise<Colour> {
  await movePlayerTo(page, spot.theta, spot.phi);
  return page.evaluate(async () => {
    const viewUrl: string = '/js/View.js';
    const { view } = await import(viewUrl) as {
      view: {
        scene: unknown; camera: unknown;
        renderer: {
          render(scene: unknown, camera: unknown): void;
          getContext(): WebGLRenderingContext;
        };
      };
    };
    view.renderer.render(view.scene, view.camera);
    const gl = view.renderer.getContext();
    const size = 120;
    const x0 = Math.floor(gl.drawingBufferWidth / 2 - size / 2);
    const y0 = Math.floor(gl.drawingBufferHeight * 0.25 - size / 2);
    const pixels = new Uint8Array(4 * size * size);
    gl.readPixels(x0, y0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      r += pixels[i];
      g += pixels[i + 1];
      b += pixels[i + 2];
    }
    const n = size * size;
    return { r: r / n, g: g / n, b: b / n };
  });
}

test('each terrain type shows its own texture colour on the ground', async ({ page }) => {
  await ignoreServerStateUpdates(page);
  await openGame(page);
  const grass = await readGroundColour(page, GRASS);
  // grass texture is green-dominant
  expect(grass.g).toBeGreaterThan(grass.r + 10);
  const forest = await readGroundColour(page, FOREST);
  // forest floor (dead leaves) is brown: red above green above blue
  expect(forest.r).toBeGreaterThan(forest.g);
  expect(forest.g).toBeGreaterThan(forest.b);
  const sand = await readGroundColour(page, SAND);
  // beach sand is bright, its red channel above its blue one
  expect(sand.r).toBeGreaterThan(sand.b + 15);
  const snow = await readGroundColour(page, SNOW);
  // snow is light and near-neutral: the blue channel is the highest one
  expect(snow.b).toBeGreaterThan(snow.r);
  expect(snow.b).toBeGreaterThan(60);
});
