// Types for tools/cube_edges.js, so the Playwright spec can import it under
// strict TypeScript.
export type Square = number[];
export type Side = 'L' | 'R' | 'T' | 'B';
export interface Texel {
	x: number;
	y: number;
}
export type Edge = [Texel, Texel][];

export declare const COORD_INDS: number[][][];
export declare const U_SIGNS: number[][];
export declare const SIDES: Side[];

export declare function sideUv(side: Side, k: number, count: number): [number, number];
export declare function facePoint(square: Square, uSquare: number, vSquare: number): number[];
export declare function sideTexel(square: Square, side: Side, k: number, S: number): Texel;
export declare function faceAdjacency(): Map<string, [Square, Side] | null>;
export declare function seamTexelPairs(S: number): Edge[];
