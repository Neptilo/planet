# World maps

The world is **Vurnakel**. Two images define its planet: the terrain colour map (`img/map.png` on the client,
read by `TerrainMaterial.ts`) and the height map (`img/altitude.png`, read by
`Game.getAltitudeFromUv` in both client and server). Both use a 3×2 cube-side
layout: u runs over 3 squares, v over 2 (see `Planet.coordInds`).

## Files

| File | Size | Used in |
| --- | --- | --- |
| `client/img/map.png` | 768×512 (3×2 squares of 256) | release |
| `client/img/altitude.png`, `server/img/altitude.png` | 768×512, grayscale | release |
| `client/img/map_debug.png` | 1536×1024 | debug |
| `client/img/altitude_debug.png`, `server/img/altitude_debug.png` | 1536×1024, grayscale | debug |

Two `altitude.png` copies exist (client and server) and must stay byte-identical;
`make_seamless_map.js` is deterministic, so regenerating both from one input keeps
them equal.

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

A cube face meets its neighbours along four edges, and on each edge both faces
show one row or column of their own square: those two strips must carry the same
values. Which texels pair up is not guessable from strip names — on the wrap
perimeter the first column of the texture meets *rows*, not the last column — so
`tools/cube_edges.js` derives it from the same cube geometry the client and the
server render (`View.ts makeBlock`, `Planet.getUnorientedCoordinates`). It reports
12 cube edges, each pairing its texels one to one.

`tools/make_seamless_map.js` averages every derived pair, then ramps inwards from
each border of a square: a pixel may not differ from its neighbour on the outside
strip by more than the largest step along the seam, floored at `127/S` so a
uniform strip still opens. That step is taken over both the outer strip and the
inner one being edited, so a sharp feature already present is not flattened. A
pixel already within the bound keeps its value, so the ramp only reaches as far as
a cliff forces it. Each strip one pixel deeper covers one pixel less at each end,
so the ramp forms a triangle pointing into the square instead of a full-width band.
The ramp stays inside its square and makes one ordered pass, then at most
`CLEANUP_PASSES` more.

A texel that a cube edge binds to another face is never moved by the ramp. Moving
it would drag its far partner, and a sweep reaching the opposite border of a square
would flatten that whole border into a single value — visible as a bright line
where a flat border meets a varying row.

The map keeps its size, so a square is read from its own first pixel to its own last,
with no margin to skip and no bleed into the neighbouring square: the pairing above,
and the seam tool's border work, depend on it. The read itself is
[altitude_sampling.md](altitude_sampling.md).

Both scripts take `[input] [output]` paths and work for any power-of-two square
side; `make_seamless_map.js` resizes a non-conforming input to the nearest
power-of-two square first. They share `tools/map_image.js`.

A strip is only meaningful per cube edge: the row at a square's bottom meets the
bottom row of the square below, a column of the square beside it, and so on, so
pairing whole image rows or columns is wrong.

- Tests: `tests/maps.spec.ts`; see [tests.md](tests.md).
