import { test, expect } from '@playwright/test';
import { execFileSync } from 'child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { createCanvas, loadImage } from 'canvas';

const TOOLS_DIR = fileURLToPath(new URL('../tools/', import.meta.url));
const MAKE_SEAMLESS = join(TOOLS_DIR, 'make_seamless_map.js');

function writeRandomMap(filePath: string, width: number, height: number) {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(width, height);
  for (let i = 0; i < image.data.length; i++)
    image.data[i] = i % 4 === 3 ? 255 : (i * 37) % 256;
  ctx.putImageData(image, 0, 0);
  writeFileSync(filePath, canvas.toBuffer('image/png'));
}

async function readPixels(filePath: string): Promise<Buffer> {
  const image = await loadImage(filePath);
  const canvas = createCanvas(image.width, image.height);
  canvas.getContext('2d').drawImage(image, 0, 0);
  return Buffer.from(
    canvas.getContext('2d').getImageData(0, 0, image.width, image.height).data);
}

// Write a random map of the given size into a fresh temp dir and run the seam
// tool on it; returns the produced file's path. Every map test needs this.
async function seamlessFromRandom(width: number, height: number) {
  const dir = mkdtempSync(join(tmpdir(), 'planet-maps-'));
  const input = join(dir, 'in.png');
  const seamless = join(dir, 'seamless.png');
  writeRandomMap(input, width, height);
  execFileSync(process.execPath, [MAKE_SEAMLESS, input, seamless]);
  return seamless;
}

test('a seamless map carries no transparent pixel', async () => {
  const pixels = await readPixels(await seamlessFromRandom(48, 32));
  let transparent = 0;
  for (let i = 3; i < pixels.length; i += 4)
    if (pixels[i] !== 255)
      transparent++;
  expect(transparent).toBe(0);
});

test('a seamless map keeps the size of its original', async () => {
  const image = await loadImage(await seamlessFromRandom(96, 64));
  expect([image.width, image.height]).toEqual([96, 64]);
});

test('the texels of every cube edge carry the same values', async () => {
  const S = 32;
  const pixels = await readPixels(await seamlessFromRandom(3 * S, 2 * S));
  const width = 3 * S;
  const { seamTexelPairs } = await import('../tools/cube_edges.js');
  let worstGap = 0;
  for (const edge of seamTexelPairs(S))
    for (const [a, b] of edge)
      for (let c = 0; c < 3; c++)
        worstGap = Math.max(worstGap, Math.abs(
          pixels[4 * (a.y * width + a.x) + c] - pixels[4 * (b.y * width + b.x) + c]));
  expect(worstGap).toBe(0);
});

test('a map that is not 3x2 power-of-two squares is resized before becoming seamless', async () => {
  const image = await loadImage(await seamlessFromRandom(100, 70));
  // sides round to the nearest power of two: 32 px, so a 3x2 grid of them
  expect([image.width, image.height]).toEqual([96, 64]);
});

// Read the planet's size, altitude range and altitude map from a fresh Node
// process, in release or debug mode; `--debug` selects debug mode. The probe
// lives in server/js so the planet's map path (relative to argv[1]) resolves.
async function readPlanetScale(debug: boolean) {
  const probe = join(TOOLS_DIR, '../server/js/_planet_probe.mjs');
  writeFileSync(probe, `
    import { Planet } from './scene/Planet.js';
    const p = new Planet();
    await new Promise(resolve => setTimeout(resolve, 500));
    console.log(JSON.stringify({
      radius: p.radius, min: p.minAltitude, max: p.maxAltitude,
      map: [p.altitudeMap.width, p.altitudeMap.height]
    }));
  `);
  try {
    const out = execFileSync(process.execPath,
      [probe, ...(debug ? ['--debug'] : [])], { cwd: join(TOOLS_DIR, '..') });
    return JSON.parse(out.toString().trim().split('\n').pop()!);
  } finally {
    rmSync(probe, { force: true });
  }
}

test('release planet is larger than debug and its altitude range scales with its radius', async () => {
  const release = await readPlanetScale(false);
  expect(release).toEqual({ radius: 300, min: -7.5, max: 7.5, map: [768, 512] });
  const debug = await readPlanetScale(true);
  expect(debug).toEqual({ radius: 100, min: -2.5, max: 2.5, map: [1536, 1024] });
});
