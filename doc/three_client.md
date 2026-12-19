# Client Three.js dependency

The client runs on npm `three` 0.137.5, copied from `node_modules` into `client/js` at build.

- `@types/three` is pinned at `^0.137.0` because three 0.137 ships no types of its own.
- `BufferGeometry.setIndex(number[])` allocates a new index attribute on each call; `View.ts` keeps prebuilt `BufferAttribute` index templates shared across blocks to avoid a GL buffer per update.
- The character plane in `addCharacter` overrides its `uv` attribute by vertex index: 0.137 `PlaneGeometry` keeps the r89 vertex order (top-left, top-right, bottom-left, bottom-right). Do not reorder those four UV pairs.

