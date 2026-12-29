import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import { rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { openGame } from './helpers.js';

// side of one square of the synthetic height map, in pixels
const S = 32;
const MAP_WIDTH = 3 * S;
const MAP_HEIGHT = 2 * S;
const MIN_ALTITUDE = -7.5;
const MAX_ALTITUDE = 7.5;

// value of the pixel at (x, y): linear in both coordinates, so interpolating
// the four pixels around a sample gives back the value at the sample itself
function pixelValue(x: number, y: number) {
  return 40 + x + 4 * y;
}

const MAP_DATA: number[] = [];
for (let y = 0; y < MAP_HEIGHT; y++)
  for (let x = 0; x < MAP_WIDTH; x++)
    MAP_DATA.push(pixelValue(x, y));

type Sample = { px: number; py: number };

// altitude of each sample, expressed back in height-map units (0-255)
async function readPixelValues(page: Page, samples: Sample[]): Promise<number[]> {
  return page.evaluate(async ({ data, width, height, samples, S }) => {
    const sceneUrl: string = '/js/scene/Scene.js';
    const gameUrl: string = '/js/Game.js';
    type ClientPlanet = {
      altitudeMap: { width: number; height: number; data: number[] };
      minAltitude: number;
      maxAltitude: number;
    };
    const { Scene } = await import(sceneUrl) as { Scene: { planet: ClientPlanet } };
    const { Game } = await import(gameUrl) as {
      Game: { getAltitudeFromUv(uv: number[], square: number[], planet: ClientPlanet): number };
    };
    const planet = Scene.planet;
    planet.altitudeMap = { width, height, data };
    return samples.map(sample => {
      const uv = [sample.px / (S - 1), 1 - sample.py / (S - 1)];
      const altitude = Game.getAltitudeFromUv(uv, [0, 0], planet);
      return (altitude - planet.minAltitude) / (planet.maxAltitude - planet.minAltitude) * 255;
    });
  }, { data: MAP_DATA, width: MAP_WIDTH, height: MAP_HEIGHT, samples, S });
}

test('a sample between two pixel centres takes the height of the four pixels around it', async ({ page }) => {
  await openGame(page);
  const sample = { px: 10.25, py: 6.75 };
  const [value] = await readPixelValues(page, [sample]);
  expect(value).toBeCloseTo(pixelValue(sample.px, sample.py), 6);
});

test('the height does not step where one pixel ends and the next begins', async ({ page }) => {
  await openGame(page);
  // the edge between the pixels at x=14 and x=15 sits at x=14.5; a span of the
  // same width well inside the pixel at x=13 is the control
  const samples = [
    { px: 13.4, py: 6.5 }, { px: 13.42, py: 6.5 },
    { px: 14.49, py: 6.5 }, { px: 14.51, py: 6.5 },
  ];
  const [inside0, inside1, edge0, edge1] = await readPixelValues(page, samples);
  expect(edge1 - edge0).toBeCloseTo(inside1 - inside0, 6);
});

// Read the same altitude from the server's copy of the sampler, in a fresh Node
// process. The probe lives in server/js so its relative import resolves there.
function readServerPixelValue(sample: Sample) {
  const probe = join(fileURLToPath(new URL('../server/js/', import.meta.url)), '_altitude_probe.mjs');
  writeFileSync(probe, `
    import { Game } from './Game.js';
    const planet = {
      altitudeMap: { width: ${MAP_WIDTH}, height: ${MAP_HEIGHT}, data: ${JSON.stringify(MAP_DATA)} },
      minAltitude: ${MIN_ALTITUDE}, maxAltitude: ${MAX_ALTITUDE}
    };
    const altitude = Game.getAltitudeFromUv(
      ${sample.px} / ${S - 1}, 1 - ${sample.py} / ${S - 1}, [0, 0], planet);
    console.log(altitude);
  `);
  let out: Buffer;
  try {
    // Playwright forces coloured child output, so the value arrives wrapped in
    // ANSI escape codes
    out = execFileSync(process.execPath, [probe], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' },
    });
  } catch (error) {
    throw new Error('probe failed: ' + String((error as { stderr?: Buffer }).stderr));
  }
  const printed = out.toString().replace(/\u001b\[[0-9;]*m/g, '').trim().split('\n').pop()!;
  rmSync(probe, { force: true });
  const altitude = Number(printed);
  return (altitude - MIN_ALTITUDE) / (MAX_ALTITUDE - MIN_ALTITUDE) * 255;
}

test('the server samples the same interpolated height as the client', async () => {
  const sample = { px: 10.25, py: 6.75 };
  expect(readServerPixelValue(sample)).toBeCloseTo(pixelValue(sample.px, sample.py), 6);
});
