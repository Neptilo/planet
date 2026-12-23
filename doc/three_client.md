# Client Three.js dependency

The client runs on npm `three` 0.137.5, copied from `node_modules` into `client/js` at build.

- `@types/three` is pinned at `^0.137.0` because three 0.137 ships no types of its own.
- `BufferGeometry.setIndex(number[])` allocates a new index attribute on each call; `View.ts` keeps prebuilt `BufferAttribute` index templates shared across blocks to avoid a GL buffer per update.
- Those index templates are shared, so `View.remove` sets `geometry.index = null` before `geometry.dispose()`: disposing with the index set deletes the GL buffer the other blocks still draw with.
- Blocks share the planet's material (`Planet.material`), never a per-block clone: a material disposed with a block would kill every other block.
- `client/ts/dispose.ts` (`disposeObject`) detaches an object and disposes its geometries, materials and `map` recursively. Only pass it objects owning their resources: removed characters, dropped and replaced balloons, `DebugView` links and node meshes use it.
- `View.renderer` exposes the `WebGLRenderer` so tests can read `renderer.info.memory`.
- The character plane in `addCharacter` overrides its `uv` attribute by vertex index: 0.137 `PlaneGeometry` keeps the r89 vertex order (top-left, top-right, bottom-left, bottom-right). Do not reorder those four UV pairs.

