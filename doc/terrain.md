# Terrain blocks: refinement and unloading

`client/ts/scene/Planet.ts` (`updateTerrain`) loads top-level blocks within `blockLoadDistance` and unloads them past `blockUnloadDistance`. Inside each top-level block, `client/ts/scene/TerrainVisitor.ts` (`visitBlockNode`) refines or unrefines sub-blocks by distance from the player, using `loadDist`, `unloadOffset` and `depthMax`: a node farther than `loadDist * (1 - depth / (1 + depthMax)) + unloadOffset` unloads its children and shows itself.

- A far node whose children cannot merge yet (a child has two neighbours on one side, i.e. a finer neighbour) must still have its children visited, so the finer neighbour can unrefine bottom-up. Skipping that subtree left far blocks refined forever (issue #19).
- Every refined node has a mesh, every mesh is in `View`'s `nodeToMeshMap`; `View.isShown` tests whether the mesh's parent is the scene.
- Tests: `tests/terrain.spec.ts` (far-refined-node check and block geometry release); see [tests.md](tests.md) for the teleporting trick used to move the player client-side.
- Terrain colour and textures (map palette to type, tiling, blending): see [terrain_textures.md](terrain_textures.md).
