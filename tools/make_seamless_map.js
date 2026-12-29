// Make a 3x2 cube-side map (width = 3*S, height = 2*S, S a power of two) wrap
// without a seam on a sphere. The map keeps its original size.
//
// Each of the six squares is one cube face. Two faces meet along a cube edge, and
// on that edge each face shows one row or column of its own square: those two
// strips must hold the same values. tools/cube_edges.js derives which texels pair
// up, from the same cube geometry the client and server render.
//
// On a seamless map every such pair carries the average of the two, so both faces
// read the same border. The relaxation then turns what a border leaves into a
// ramp: it walks inwards from the border, inside its own square, and bounds each
// pixel by its neighbour on the strip just outside. Whatever it writes is mirrored
// onto the partner texel of the same cube edge, so no ramp can split a seam.
//
// The map keeps its size, so the sampler reads a square from its own first pixel
// to its own last, with no margin to skip: Game.getAltitudeFromUv maps (S - 1) * uv
// onto pixel 0 through pixel S - 1.
// Usage: node tools/make_seamless_map.js [in.png] [out.png]
import { createCanvas } from 'canvas';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { drawImage, isPowerOfTwo } from './map_image.js';
import { seamTexelPairs } from './cube_edges.js';

const toolsDir = path.dirname(fileURLToPath(import.meta.url));
const inPath = process.argv[2] ?? path.join(toolsDir, 'in.png');
const outPath = process.argv[3] ?? path.join(toolsDir, 'out.png');

// a uniform strip has a null slope, which would forbid any change: this floor
// keeps the bound open so a cliff still ramps, and this many units over a full
// square side lets the ramp reach the square centre from its edge
const SLOPE_TOTAL = 127;
const CLEANUP_PASSES = 4;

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

// Average the texels of each cube edge, on a float buffer so repeated averaging
// does not drift by rounding. A cube corner binds three texels, so the averaging
// runs over whole groups: averaging pair by pair would leave a group spread out.
function averageSeams(values, group) {
	const seen = new Set();
	for (const [index, members] of group) {
		if (seen.has(index))
			continue;
		for (const member of members)
			seen.add(member);
		for (let c = 0; c < 3; c++) {
			let total = 0;
			for (const member of members)
				total += values[4 * member + c];
			const mean = total / members.length;
			for (const member of members)
				values[4 * member + c] = mean;
		}
	}
}

// Groups of texels that must keep the same value because a cube edge joins them:
// one entry per texel, listing every texel it is bound to (a cube corner binds
// several).
function seamGroups(edges, width) {
	const parent = new Map();
	const find = i => {
		while (parent.get(i) !== i) {
			parent.set(i, parent.get(parent.get(i)));
			i = parent.get(i);
		}
		return i;
	};
	const index = texel => texel.y * width + texel.x;
	const union = (a, b) => {
		const ra = find(a);
		const rb = find(b);
		if (ra !== rb)
			parent.set(ra, rb);
	};
	for (const edge of edges)
		for (const [a, b] of edge) {
			const ia = index(a);
			const ib = index(b);
			if (!parent.has(ia)) parent.set(ia, ia);
			if (!parent.has(ib)) parent.set(ib, ib);
			union(ia, ib);
		}
	const byRoot = new Map();
	for (const key of parent.keys()) {
		const root = find(key);
		if (!byRoot.has(root))
			byRoot.set(root, []);
		byRoot.get(root).push(key);
	}
	const group = new Map();
	for (const members of byRoot.values())
		if (members.length > 1)
			for (const i of members)
				group.set(i, members);
	return group;
}

// Walk inwards from one border of a square, one strip at a time, and bound each
// pixel by its neighbour on the strip just outside it. That neighbour allows its
// own value plus or minus its slope, the largest step to the pixels beside it
// along the strip. A cliff therefore becomes a ramp, and a pixel already within
// the bound keeps its value untouched. The walk stays inside the square and stops
// at the first strip that needed no change. Returns whether it moved a pixel.
//
// Each strip one pixel deeper covers one pixel less at each end, so the ramp forms
// a triangle pointing into the square instead of a full-width band: the two
// borders that meet at a corner then leave a wedge between their ramps rather than
// fighting over the same pixels.
function relaxFromBorder(values, width, border, slopeFloor, setValue) {
	const { x0, x1, y0, y1, axis, seed, dir } = border;
	const reach = axis === 'x' ? (dir > 0 ? x1 - seed : seed - x0) : (dir > 0 ? y1 - seed : seed - y0);
	const alongCount = axis === 'x' ? y1 - y0 + 1 : x1 - x0 + 1;
	const alongStart = axis === 'x' ? y0 : x0;
	const indexOf = (strip, k) => axis === 'x'
		? (alongStart + k) * width + seed + dir * strip
		: (seed + dir * strip) * width + alongStart + k;
	let moved = false;
	for (let strip = 1; strip <= reach; strip++) {
		let changed = false;
		// the strip one pixel inwards is one pixel shorter at each end
		const first = Math.min(strip - 1, alongCount);
		const last = Math.max(alongCount - 1 - (strip - 1), first - 1);
		for (let k = first; k <= last; k++) {
			const outer = indexOf(strip - 1, k);
			const inner = indexOf(strip, k);
			// the slope is the largest step along the seam, taken from both strips:
			// the outer one, which sets the bound, and the inner one being edited,
			// so a sharp feature already present there is not flattened
			let slope = slopeFloor;
			for (const base of [outer, inner])
				for (const t of [-1, 1]) {
					if (k + t < first || k + t > last)
						continue;
					const along = axis === 'x' ? base + t * width : base + t;
					for (let c = 0; c < 3; c++)
						slope = Math.max(slope,
							Math.abs(values[4 * base + c] - values[4 * along + c]));
				}
			for (let c = 0; c < 3; c++) {
				const gap = values[4 * inner + c] - values[4 * outer + c];
				if (gap > slope) {
					setValue(inner, c, values[4 * outer + c] + slope);
					changed = true;
					moved = true;
				} else if (gap < -slope) {
					setValue(inner, c, values[4 * outer + c] - slope);
					changed = true;
					moved = true;
				}
			}
		}
		if (!changed)
			break;
	}
	return moved;
}

function makeSeamless(origCtx, width, height) {
	const W = width / 3;
	const H = height / 2;
	const out = createCanvas(width, height);
	const ctx = out.getContext('2d');
	ctx.drawImage(origCtx.canvas, 0, 0);

	const image = ctx.getImageData(0, 0, width, height);
	const data = image.data;
	const values = Float32Array.from(data);
	const edges = seamTexelPairs(W);
	const group = seamGroups(edges, width);

	averageSeams(values, group);

	const setValue = (i, c, value) => {
		// a texel bound to another face by a cube edge never moves: moving it
		// would drag its far partner, and a sweep reaching the opposite border of
		// a square would flatten that border into one value
		if (group.has(i))
			return;
		values[4 * i + c] = value;
	};
	const slopeFloor = SLOPE_TOTAL / W;
	const borders = [];
	for (let col = 0; col < 3; col++)
		for (let row = 0; row < 2; row++) {
			const x0 = col * W;
			const x1 = x0 + W - 1;
			const y0 = row * H;
			const y1 = y0 + H - 1;
			// every border of a square meets another face on a cube edge, so
			// every border ramps inwards from its own side
			for (const [axis, seed, dir] of [
				['x', x0, 1], ['x', x1, -1], ['y', y0, 1], ['y', y1, -1]
			])
				borders.push({ x0, x1, y0, y1, axis, seed, dir });
		}
	const sweep = () => {
		let moved = false;
		for (const border of borders)
			moved = relaxFromBorder(values, width, border,
				slopeFloor, setValue) || moved;
		return moved;
	};
	sweep();
	for (let pass = 0; pass < CLEANUP_PASSES && sweep(); pass++);
	for (let i = 0; i < data.length; i++)
		data[i] = Math.round(values[i]);
	ctx.putImageData(image, 0, 0);
	return out;
}

const { ctx, width, height } = loadContext(inPath);
const out = makeSeamless(ctx, width, height);
fs.writeFileSync(outPath, out.toBuffer('image/png'));
console.log(`${inPath} ${width}x${height} -> ${outPath} ${out.width}x${out.height}`);
