// The planet's six cube faces are laid out on a 3x2 grid of S-pixel squares
// (Planet.squareInds). Two faces meet along a cube edge, and on that edge each
// face shows one row or column of its own square. Those two strips hold the same
// values on a seamless map, so a map can carry them on one side only by copying
// one to the other. This module derives that correspondence from the cube
// geometry used by the client and the server, then reads it back as texel pairs.
//
// A strip is only meaningful per edge: the row at the bottom of a square meets
// the bottom row of the square below it, one column of the square beside it, and
// so on. Pairing whole rows or columns across the texture is therefore wrong, and
// pairing column 0 with the last column of the texture is wrong too: they meet
// rows, not each other.
//
// The geometry mirrors client/ts/View.ts makeBlock and Planet.getUnorientedCoordinates.
// Keep them in step.

const SQUARE_RADIUS = 300;
// samples along one face side, enough to tell an edge from a near miss
const PROBE_SAMPLES = 129;
const COINCIDENT = 1e-3;

export const COORD_INDS = [
	[[1, 2], [1, 0], [1, 2]],
	[[2, 1], [0, 1], [2, 1]],
	[[0, 0], [2, 2], [0, 0]]];
const COORD_SIGNS = [
	[[1, -1], [1, 1], [1, 1]],
	[[-1, 1], [1, 1], [1, 1]],
	[[-1, 1], [-1, 1], [1, -1]]];
export const U_SIGNS = [[-1, 1], [1, 1], [1, -1]];

export const SIDES = ['L', 'R', 'T', 'B'];

// uv on the face for position k along one of its sides; uSquare and vSquare
// run 0..1 across the face
export function sideUv(side, k, count) {
	const t = count === 1 ? 0 : k / (count - 1);
	if (side === 'L') return [0, 1 - t];
	if (side === 'R') return [1, 1 - t];
	if (side === 'T') return [t, 1];
	return [t, 0];
}

// world position of a point on a face, before altitude
export function facePoint(square, uSquare, vSquare) {
	const u = 2 * uSquare - 1;
	const v = 2 * vSquare - 1;
	const fac = SQUARE_RADIUS / Math.sqrt(1 + u * u + v * v);
	const local = [fac * u, fac * v, fac];
	const world = [];
	for (let k = 0; k < 3; k++)
		world[k] = COORD_SIGNS[k][square[0]][square[1]] * local[COORD_INDS[k][square[0]][square[1]]];
	return world;
}

const distance = (a, b) =>
	Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// Position of texel k along a face side, in map coordinates. A left or right side
// is a column and a top or bottom side a row. The sampler maps a face UV with
// `(S - 1) * uv` onto pixel 0 through pixel S - 1, and its v runs 0 at row offset
// S-1 to 1 at row offset 0, so a top side is the square's first row and a bottom
// side its last.
export function sideTexel(square, side, k, S) {
	if (side === 'L' || side === 'R')
		return { x: square[0] * S + (side === 'L' ? 0 : S - 1), y: square[1] * S + k };
	return { x: square[0] * S + k, y: square[1] * S + (side === 'T' ? 0 : S - 1) };
}

function sideCurve(square, side, count) {
	const curve = [];
	for (let k = 0; k < count; k++) {
		const [u, v] = sideUv(side, k, count);
		curve.push(facePoint(square, u, v));
	}
	return curve;
}

// For each face side, the face and side it meets along the cube edge, or null.
export function faceAdjacency() {
	const faces = [];
	for (let i = 0; i < 3; i++)
		for (let j = 0; j < 2; j++)
			faces.push([i, j]);
	const curves = new Map();
	for (const square of faces)
		for (const side of SIDES)
			curves.set(square + ',' + side, sideCurve(square, side, PROBE_SAMPLES));
	// do two sides trace the same cube edge? Every sample of one must sit on a
	// sample of the other, so compare them in step, both ways round.
	const sameEdge = (a, b) => {
		const forward = a.every((point, k) => distance(point, b[k]) <= COINCIDENT);
		const backward = a.every((point, k) => distance(point, b[b.length - 1 - k]) <= COINCIDENT);
		return forward || backward;
	};
	const adjacency = new Map();
	for (const square of faces) {
		for (const side of SIDES) {
			const own = curves.get(square + ',' + side);
			let found = null;
			for (const other of faces) {
				if (other.join() === square.join())
					continue;
				for (const otherSide of SIDES) {
					if (!sameEdge(own, curves.get(other + ',' + otherSide)))
						continue;
					found = [other, otherSide];
					break;
				}
				if (found)
					break;
			}
			adjacency.set(square + ',' + side, found);
		}
	}
	return adjacency;
}

// The texel pairs of one cube edge: for each of the S positions along the edge,
// the two map texels showing it. Both sides are sampled at the same S positions
// along the edge, so the pairs follow from walking each side in step: whichever
// way a side runs, its texel k sits at the same distance along the edge as the
// partner's texel k or S-1-k.
function edgeTexelPairs(squareA, sideA, squareB, sideB, S) {
	// arc-length position of texel k along each side, from that side's first texel
	const along = (square, side, k) => {
		const [u, v] = sideUv(side, k, S);
		return facePoint(square, u, v);
	};
	const first = sideTexel(squareA, sideA, 0, S);
	const firstB = sideTexel(squareB, sideB, 0, S);
	const lastB = sideTexel(squareB, sideB, S - 1, S);
	// pick the direction of B that puts its first texel nearest A's first texel
	const forward = distance(along(squareA, sideA, 0), along(squareB, sideB, 0))
		<= distance(along(squareA, sideA, 0), along(squareB, sideB, S - 1));
	const pairs = [];
	for (let k = 0; k < S; k++) {
		const m = forward ? k : S - 1 - k;
		pairs.push([sideTexel(squareA, sideA, k, S), sideTexel(squareB, sideB, m, S)]);
	}
	return { pairs, bijective: true };
}

// Every cube edge of the map: for each of the S positions along it, the two
// texels that must carry the same value. Each edge appears once; the pair order
// is arbitrary.
export function seamTexelPairs(S) {
	const adjacency = faceAdjacency();
	const done = new Set();
	const edges = [];
	for (const [key, other] of adjacency) {
		if (!other)
			continue;
		const [i, j, side] = key.split(',');
		const squareA = [Number(i), Number(j)];
		const squareB = other[0];
		const sideB = other[1];
		const id = [key, squareB + ',' + sideB].sort().join('|');
		if (done.has(id))
			continue;
		done.add(id);
		const { pairs, bijective } = edgeTexelPairs(squareA, side, squareB, sideB, S);
		if (!bijective)
			throw new Error(`cube edge ${id} does not pair its texels one to one`);
		edges.push(pairs);
	}
	return edges;
}
