# Terrain textures

`client/ts/TerrainMaterial.ts` (`createTerrainMaterial`) builds `Planet.material` — a
`MeshLambertMaterial` whose `onBeforeCompile` shader reads the block's colour from `img/map.png`
(`img/map_debug.png` in debug mode; see [map_assets.md](map_assets.md)),
maps it to a terrain type and blends that type's tileable textures. Lighting, shadows and
`toneMapped = false` are the plain Lambert material's.

## Types and sources

`TERRAIN_TYPES` pairs each map colour with textures under `img/terrain/`; all six files are CC0
(Poly Haven: https://polyhaven.com/license, ambientCG: https://ambientcg.com/) and were downscaled
from 1K to 512 px JPEG.

| Type | Map colour | Texture | Source |
| --- | --- | --- | --- |
| seaBed | (0, 212, 180) | `coast_sand_01.jpg` | Poly Haven Coast Sand 01 |
| forest | (0, 128, 0) | `dry_decay_leaves.jpg` | Poly Haven Dry Decay Leaves |
| grass | (120, 200, 60) | `grass.jpg` | ambientCG Grass007 |
| rock | (128, 128, 128) | `rocks_ground_04.jpg` | Poly Haven Rocks Ground 04 |
| sand | (244, 240, 127) | `sand_01.jpg` | Poly Haven Sand 01 |
| snow | (185, 255, 246) | `snow.jpg` | ambientCG Snow008A |

- The map paints grass with that light green, including its anti-aliased edge blends with
  neighbouring colours: the grass edge blends into the neighbouring type, not into a third colour.
- A map colour outside all palette entries (the chessboard test platform) gets `FALLBACK_TYPE`
  (`rock`).

### Finding a replacement texture

Both providers expose a JSON API (CC0, no key): list assets and preview candidates before
downloading a full-size file.

- Poly Haven: `https://api.polyhaven.com/assets?t=textures` lists every texture (name,
  categories, tags); filter it in Python. `https://api.polyhaven.com/files/<id>` gives the download
  URL (`Diffuse` → `1k` → `jpg` → `url`); a thumbnail is
  `https://cdn.polyhaven.com/asset_img/thumbs/<id>.png?width=256&height=256`.
- ambientCG: `https://ambientcg.com/api/v2/full_json?type=Material&q=<topic>&limit=10` lists
  assets (`assetId`, `tags`; preview URLs under `previewImage['512-PNG']`). A full set is
  `https://ambientcg.com/get?file=<assetId>_1K-JPG.zip`; the diffuse map inside is
  `<assetId>_1K-JPG_Color.jpg`. Poly Haven 1K diffuse files are
  `https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/<id>/<id>_diff_1k.jpg` (some are
  `_col_1k.jpg`; the `files/<id>` JSON has the exact URL).
- Build a small contact sheet from the downloaded previews and look at it once, instead of
  opening candidates one by one; then downscale the chosen 1K file to 512 px JPEG.
- Licence: both sites are CC0 (https://polyhaven.com/license, https://ambientcg.com/); no
  attribution is required but the source goes in the table above.

## Tiling and transitions

- **Tiling is radius-independent**: `tilesPerSquare = π/2 · planetRadius / TILE_WORLD_SIZE` (one
  tile = 4 world units) and the map UV scale is `(3, 2) · tilesPerSquare`, matching the maps' 3×2
  cube-side layout (see [map_assets.md](map_assets.md)). Block UVs are planet-wide, so tiles continue across block, LOD and cube-side
  seams with no per-block offset.
- **Transitions blend their two neighbouring types**: weight
  `clamp((dMin + BLEND_BAND − d) / BLEND_BAND, 0, 1)` from the RGB distance `d` to each palette
  colour, weighted textures averaged and normalised by the weight sum. `BLEND_BAND` (20/255) is
  about the map's anti-aliasing width, so a grass/forest edge blends grass with forest, not a
  third type.
- **Several textures per type**: a hashed world cell (`VARIANT_CELL_SIZE`) picks the variant;
  every variant is sampled and selected with `step()`, never inside a branch.

## Pitfalls

- GLSL `min()` takes two arguments: the shader folds distances pairwise; a wider `min(…)` compiles
  in TypeScript and fails at shader link time.
- Shader errors from `onBeforeCompile` surface only in the browser console
  (`THREE.WebGLProgram: Shader Error`), never in `tsc`.
- `tests/sky.spec.ts` asserts day-side ground brightness above 100; a darker texture or blend rule
  breaks it. `tests/terrain_textures.spec.ts` checks one day-side spot per type; see [tests.md](tests.md).
