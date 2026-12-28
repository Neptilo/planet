// Shared helpers for the map tools: open an image as a 2D canvas context and
// check a square side is a power of two.
import { createCanvas, Image } from 'canvas';
import fs from 'fs';

export function isPowerOfTwo(n) {
	return n > 0 && (n & (n - 1)) === 0;
}

export function loadImage(filePath) {
	const img = new Image;
	img.src = fs.readFileSync(filePath);
	return img;
}

// Draw an image on a canvas of the given size (default: its own size) and
// return the 2D context.
export function drawImage(filePath, width, height) {
	const img = loadImage(filePath);
	width ??= img.width;
	height ??= img.height;
	const ctx = createCanvas(width, height).getContext('2d');
	ctx.drawImage(img, 0, 0, width, height);
	return { ctx, width, height, imageWidth: img.width, imageHeight: img.height };
}
