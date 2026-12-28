# World maps

The world is **Vurnakel**. Two images define its planet: the terrain colour map (`img/map.png` on the client,
read by `TerrainMaterial.ts`) and the height map (`img/altitude.png`, read by
`Game.getAltitudeFromUv` in both client and server). Both use a 3×2 cube-side
layout: u runs over 3 squares, v over 2 (see `Planet.coordInds`).

## Files

| File | Size | Used in |
| --- | --- | --- |
| `client/img/map.png` | 1537×1026 (3×2 squares of 512 + 1×2 px seam) | release |
| `client/img/altitude.png`, `server/img/altitude.png` | 1537×1026, grayscale | release |
| `client/img/map_debug.png` | 3072×2048 | debug |
| `client/img/altitude_debug.png`, `server/img/altitude_debug.png` | 3073×2050, grayscale | debug |

The two `altitude.png` copies (client and server) must stay identical.

## Debug mode

Debug mode selects the debug maps and the small planet: `--debug` on the command
line or `DEBUG=1` in the environment (server `Debug.ts`). The server sends the
flag in `acceptConnection`; the client stores it in `Debug.enabled` (`client/ts/Debug.ts`)
before `Scene.init()` creates the planet, so the map names resolve on first use.
`client/debug.html` (the side-by-side debug view) is independent of this flag.

- Release planet radius 300, debug radius 100; `minAltitude`/`maxAltitude` are
  `±ALTITUDE_RATIO · radius`. Change the constants in both `scene/Planet.ts` copies.
- The release height map has its coastline at mid-gray (127.5 = sea level); land and
  sea keep their relief above and below that value.

## Seamless maps

The sphere UVs wrap at u=0↔1 and v=0↔1, where a plain 3×2 map shows a cut.
`tools/make_seamless_map.js` turns a 3×2 map of square side S into a `3S+1` × `2S+2`
texture whose margins carry the opposite edge (see the script header for the
layout); `tools/retrieve_orig_map.js` is the inverse.

Both scripts take `[input] [output]` paths, work for any power-of-two square side,
and `make_seamless_map.js` resizes a non-conforming input to the nearest
power-of-two square first; they share `tools/map_image.js`.

- To edit a release map, run `retrieve_orig_map.js`, edit the 3S×2S map, then
  `make_seamless_map.js` again — the margins are derived pixels.
- Tests: `tests/maps.spec.ts`; see [tests.md](tests.md).
