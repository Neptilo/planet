import { test, expect } from '@playwright/test';
import { execFileSync } from 'child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { createCanvas, loadImage } from 'canvas';

const TOOLS_DIR = fileURLToPath(new URL('../tools/', import.meta.url));
const MAKE_SEAMLESS = join(TOOLS_DIR, 'make_seamless_map.js');
const RETRIEVE_ORIG = join(TOOLS_DIR, 'retrieve_orig_map.js');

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

test('making a map seamless and retrieving it gives back the original pixels', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'planet-maps-'));
  const input = join(dir, 'in.png');
  const seamless = join(dir, 'seamless.png');
  const back = join(dir, 'back.png');
  writeRandomMap(input, 48, 32);
  execFileSync(process.execPath, [MAKE_SEAMLESS, input, seamless]);
  execFileSync(process.execPath, [RETRIEVE_ORIG, seamless, back]);
  expect(await readPixels(back)).toEqual(await readPixels(input));
});

test('a map that is not 3x2 power-of-two squares is resized before becoming seamless', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'planet-maps-'));
  const input = join(dir, 'odd.png');
  const seamless = join(dir, 'seamless.png');
  writeRandomMap(input, 100, 70);
  execFileSync(process.execPath, [MAKE_SEAMLESS, input, seamless]);
  const image = await loadImage(seamless);
  // sides round to the nearest power of two: 32 px, so 3x2 squares plus margins
  expect([image.width, image.height]).toEqual([97, 66]);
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
  expect(release).toEqual({ radius: 300, min: -7.5, max: 7.5, map: [1537, 1026] });
  const debug = await readPlanetScale(true);
  expect(debug).toEqual({ radius: 100, min: -2.5, max: 2.5, map: [3073, 2050] });
});
