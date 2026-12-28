// Inverse of make_seamless_map.js: crop the six squares back out of a seamless
// map (width = 3*S + 1, height = 2*S + 2, S a power of two) into a plain 3x2
// cube-side map (width = 3*S, height = 2*S).
// Usage: node tools/retrieve_orig_map.js [in.png] [out.png]
import { createCanvas } from 'canvas';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { drawImage, isPowerOfTwo } from './map_image.js';

const toolsDir = path.dirname(fileURLToPath(import.meta.url));
const inPath = process.argv[2] ?? path.join(toolsDir, 'in.png');
const outPath = process.argv[3] ?? path.join(toolsDir, 'out.png');

function retrieveOrig(origCtx, width, height) {
	const W = (width - 1) / 3;
	const H = (height - 2) / 2;
	if (!Number.isInteger(W) || width - 1 !== 3 * W || height - 2 !== 2 * H
		|| !isPowerOfTwo(W)) {
		throw new Error(
			`Input must be a seamless 3x2 map (3S+1 x 2S+2, S a power of two), got ${width}x${height}`);
	}
	const newCtx = createCanvas(width - 1, height - 2).getContext('2d');
	const copy = (sx, sy, sw, sh, dx, dy) =>
		newCtx.putImageData(origCtx.getImageData(sx, sy, sw, sh), dx, dy);

	// copy original squares
	copy(0, 0, W, H, 0, 0);
	copy(W, 0, W, H, W, 0);
	copy(2 * W, 1, W, H, 2 * W, 0);
	copy(0, H + 2, W, H, 0, H);
	copy(W, H + 1, W, H, W, H);
	copy(2 * W, H + 1, W, H, 2 * W, H);
	return newCtx.canvas;
}

const { ctx, width, height } = drawImage(inPath);
const out = retrieveOrig(ctx, width, height);
fs.writeFileSync(outPath, out.toBuffer('image/png'));
console.log(`${inPath} ${width}x${height} -> ${outPath} ${out.width}x${out.height}`);
