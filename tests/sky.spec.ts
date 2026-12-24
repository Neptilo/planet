import { test, expect, type Page } from '@playwright/test';
import { ignoreServerStateUpdates, openGame, pageErrors } from './helpers.js';

test.afterEach(async ({ page }) => {
  expect(pageErrors.get(page) ?? [], 'uncaught page errors').toEqual([]);
});

type Brightness = { sky: number; ground: number };

// Mean brightness of the top row (sky above the horizon) and bottom row (ground) of the
// canvas, after moving the player to the given position and rendering a frame there.
function brightnessAt(page: Page, theta: number, phi: number): Promise<Brightness> {
  return page.evaluate(async ({ theta, phi }) => {
    const sceneUrl: string = '/js/scene/Scene.js';
    const { Scene } = await import(sceneUrl) as {
      Scene: { player: { sphericalPosition: { theta: number; phi: number } } };
    };
    Scene.player.sphericalPosition.theta = theta;
    Scene.player.sphericalPosition.phi = phi;
    await new Promise(resolve =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(null))));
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
    const width = gl.drawingBufferWidth;
    const height = gl.drawingBufferHeight;
    const rowMean = (y: number) => {
      const pixels = new Uint8Array(4 * width);
      gl.readPixels(0, y, width, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      let sum = 0;
      for (let i = 0; i < width; i++)
        sum += (pixels[4 * i] + pixels[4 * i + 1] + pixels[4 * i + 2]) / 3;
      return sum / width;
    };
    return { sky: rowMean(Math.floor(0.95 * height)), ground: rowMean(Math.floor(0.05 * height)) };
  }, { theta, phi });
}

test('sky and terrain are bright on the lit side of the planet and dark on the night side', async ({ page }) => {
  await ignoreServerStateUpdates(page);
  await openGame(page);
  // the sun shines from world +x, so +x is the day side and -x the night side
  const day = await brightnessAt(page, Math.PI / 2, Math.PI / 2);
  const night = await brightnessAt(page, Math.PI / 2, -Math.PI / 2);
  expect(day.sky).toBeGreaterThan(150);
  expect(day.ground).toBeGreaterThan(100);
  expect(night.sky).toBeLessThan(40);
  expect(night.ground).toBeLessThan(20);
});
