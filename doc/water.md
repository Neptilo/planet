# Water surface (sea level)

The transparent sea lives in `client/ts/Water.ts` (`Water`), owned by `UserView.water`; sea level is
`Planet.seaLevel` (0, declared in both client and server `scene/Planet.ts` copies). `Water.update`
is called each frame from `UserView.update`.

- **Water tiles mirror the terrain block tree one-to-one**, not a coarser water-only LoD: a water
  mesh is built with its terrain block's `sqrUvBounds`, `square`, cube-sphere projection and
  `blockFaceBuffers` index, so refinement, stitching and shore clipping stay aligned at any planet
  radius and depth. A coarser water tree would drift from the terrain it clips against — one quad
  chord error is `R·(1−cos(θ/2))`, 0.008 at R = 100 but 0.75 at R = 10 000.
- **Dry blocks get no water mesh**: the block's vertex grid is sampled while building the terrain;
  no sample below sea level means no tile.
- **Shore clipping is depth testing only**: terrain above sea level occludes the water sphere and
  submerged terrain shows through the translucent surface; no geometry is cut at the shore.
- **Rendering**: one shared `ShaderMaterial` per view with a tiling normal map
  (`client/img/waternormals.jpg`, the three.js example texture, MIT — compatible with this AGPL
  project), Fresnel sky/deep blend and a sun specular; a vertex wave displaces the surface radially.
  All animation lives in the shader and is driven by the `time` uniform set in `Water.update`:
  normal scrolling and the vertex wave, with no geometry or lifecycle involved — Gerstner waves
  could be added there without touching tiles.
- Characters walk on the sea bed; the water surface has no collision and the character can be under it.
- Tests: `tests/water.spec.ts`; see [tests.md](tests.md). A wet or dry block for a test is found from the altitude map's red channel (`minAltitude`–`maxAltitude` across 0–255): `Game.getSquareUvFromSphericalPosition` gives the square and UV, `Game.getAltitudeFromUv` samples the 9×9 vertex grid of a candidate block. Map files and planet scales: see [map_assets.md](map_assets.md).
