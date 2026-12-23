# Client Three.js dependency

The client runs on npm `three` 0.137.5, copied from `node_modules` into `client/js` at build.

- `@types/three` is pinned at `^0.137.0` because three 0.137 ships no types of its own.
- `BufferGeometry.setIndex(number[])` allocates a new index attribute on each call; `View.ts` keeps prebuilt `BufferAttribute` index templates shared across blocks to avoid a GL buffer per update.
- Those index templates are shared, so `UserView.remove` sets `geometry.index = null` before `geometry.dispose()`: disposing with the index set deletes the GL buffer the other blocks still draw with.
- Views are three independent classes behind two interfaces in `View.ts`: `TreeView` (block-tree calls: makeBlock, addBlock, hide, remove, isShown, hasMesh, optional link hooks) and `View extends TreeView` (player-facing: camera, canvas, renderer, init, onPlayerSetup, updateBlockFaceBuffer, addCharacter, makeBalloon, update). `UserView` implements `View`, `DebugView` implements `TreeView`, `SideDebugView` implements `View` by composing a `UserView` and a `DebugView`. No inheritance between views; the rest of the client drives the exported `view` singleton (`setView` swaps it when `SideDebugView` loads).
- Both view `init`s share `initRenderer(container, camera, clearColor)`, which sizes the renderer, appends the canvas and assigns `window.onresize`. Each view owns that single global, so in debug.html the debug view's handler wins.
- `DebugView` draws neighbor/child links with `addLink`/`removeLink` (named `n<neighbor>`/`c<child>`, disposed through `disposeObject`).
- Blocks share the planet's material (`Planet.material`), never a per-block clone: a material disposed with a block would kill every other block.
- `client/ts/dispose.ts` (`disposeObject`) detaches an object and disposes its geometries, materials and `map` recursively. Only pass it objects owning their resources: removed characters, dropped and replaced balloons, `DebugView` links and node meshes use it.
- `view.renderer` exposes the `WebGLRenderer` so tests can read `renderer.info.memory`.
- The character plane in `addCharacter` overrides its `uv` attribute by vertex index: 0.137 `PlaneGeometry` keeps the r89 vertex order (top-left, top-right, bottom-left, bottom-right). Do not reorder those four UV pairs.

