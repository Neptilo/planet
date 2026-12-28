// Turn a 3x2 cube-side map (width = 3*S, height = 2*S, S a power of two) into a
// texture that wraps without a seam: one extra column and two extra rows of
// pixels are filled with copies of the opposite edge, so the sphere UV seams
// carry the neighbouring edge instead of a cut.
// Usage: node tools/make_seamless_map.js [in.png] [out.png]
import { createCanvas } from 'canvas';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { drawImage, isPowerOfTwo } from './map_image.js';

const toolsDir = path.dirname(fileURLToPath(import.meta.url));
const inPath = process.argv[2] ?? path.join(toolsDir, 'in.png');
const outPath = process.argv[3] ?? path.join(toolsDir, 'out.png');

function loadContext(filePath) {
	const probe = drawImage(filePath);
	let width = probe.imageWidth;
	let height = probe.imageHeight;
	// an input that is not 3x2 squares of a power-of-two side is resized first
	if (width % 3 !== 0 || height % 2 !== 0 || width / 3 !== height / 2
		|| !isPowerOfTwo(width / 3)) {
		const S = Math.max(1, 2 ** Math.round(Math.log2(Math.min(width / 3, height / 2))));
		width = 3 * S;
		height = 2 * S;
		console.log(`resizing ${probe.imageWidth}x${probe.imageHeight} -> ${width}x${height}`);
		return drawImage(filePath, width, height);
	}
	return probe;
}

function makeSeamless(origCtx, width, height) {
	const W = width / 3;
	const H = height / 2;
	const newCtx = createCanvas(width + 1, height + 2).getContext('2d');
	const copy = (sx, sy, sw, sh, dx, dy) =>
		newCtx.putImageData(origCtx.getImageData(sx, sy, sw, sh), dx, dy);
	const copyPix = (px, py, x, y) => copy(px, py, 1, 1, x, y);

	// copy original squares
	copy(0, 0, W, H, 0, 0);
	copy(W, 0, W, H, W, 0);
	copy(2 * W, 0, W, H, 2 * W, 1);
	copy(0, H, W, H, 0, H + 2);
	copy(W, H, W, H, W, H + 1);
	copy(2 * W, H, W, H, 2 * W, H + 1);

	// copy rows of pixels from the original image
	copyPix(W, 0, 3 * W, 2 * H + 1);
	for (let i = 0; i < W; i++)
		copyPix(W + i, 0, 3 * W, 2 * H + 1 - i);
	copy(2 * W, H - 1, W, 1, 0, H + 1);
	for (let i = 1; i < W; i++)
		copyPix(i, 2 * H - 1, W - i, H);
	for (let i = 0; i < W; i++)
		copyPix(W + i, H, 3 * W, H - i);
	for (let i = 0; i < W; i++)
		copyPix(2 * W + i, H, 3 * W - i, 0);

	// copy columns of pixels from the original image
	for (let i = 1; i < H; i++)
		copyPix(0, i, 2 * W - i, 2 * H + 1);
	for (let i = 0; i < H; i++)
		copyPix(0, H + i, 2 * W - 1 - i, H);

	// fill holes with the average of their three neighbours
	const fillAvg = (points, x, y) => {
		const pix = newCtx.createImageData(1, 1);
		for (let c = 0; c < 4; c++) {
			let sum = 0;
			for (const [px, py] of points)
				sum += origCtx.getImageData(px, py, 1, 1).data[c];
			pix.data[c] = Math.round(sum / points.length);
		}
		newCtx.putImageData(pix, x, y);
	};
	fillAvg([[2 * W - 1, 0], [2 * W, 0], [3 * W - 1, H]], 2 * W, 0);
	fillAvg([[2 * W - 1, 0], [2 * W, 0], [3 * W - 1, H]], 3 * W, H + 1);
	fillAvg([[0, H - 1], [W - 1, 2 * H - 1], [W, 2 * H - 1]], 0, H);
	fillAvg([[0, H - 1], [W - 1, 2 * H - 1], [W, 2 * H - 1]], W, 2 * H + 1);
	return newCtx.canvas;
}

const { ctx, width, height } = loadContext(inPath);
const out = makeSeamless(ctx, width, height);
fs.writeFileSync(outPath, out.toBuffer('image/png'));
console.log(`${inPath} ${width}x${height} -> ${outPath} ${out.width}x${out.height}`);
