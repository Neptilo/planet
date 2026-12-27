# Client Three.js dependency

The client runs on npm `three` 0.137.5, copied from `node_modules` into `client/js` at build.

- `@types/three` is pinned at `^0.137.0` because three 0.137 ships no types of its own.
- `BufferGeometry.setIndex(number[])` allocates a new index attribute on each call; `View.ts` keeps prebuilt `BufferAttribute` index templates shared across blocks to avoid a GL buffer per update.
- Those index templates are shared, so `UserView.remove` sets `geometry.index = null` before `geometry.dispose()`: disposing with the index set deletes the GL buffer the other blocks still draw with.
- Views are three independent classes behind the `TreeView` and `View` interfaces in `View.ts`: `UserView` implements `View`, `DebugView` implements `TreeView`, `SideDebugView` implements `View` by composing a `UserView` and a `DebugView`. No inheritance between views; the rest of the client drives the exported `view` singleton (`setView` swaps it when `SideDebugView` loads).
- Both view `init`s share `initRenderer(container, camera, clearColor)`, which sizes the renderer, appends the canvas and assigns `window.onresize`. Each view owns that single global, so in debug.html the debug view's handler wins.
- `DebugView` draws neighbor/child links with `addLink`/`removeLink` (named `n<neighbor>`/`c<child>`, disposed through `disposeObject`).
- Blocks share the planet's material (`Planet.material`), never a per-block clone: a material disposed with a block would kill every other block. The material is a `MeshLambertMaterial` patched by `createTerrainMaterial`; see [terrain_textures.md](terrain_textures.md).
- `client/ts/dispose.ts` (`disposeObject`) detaches an object and disposes its geometries, materials and `map` recursively. Only pass it objects owning their resources: removed characters, dropped and replaced balloons, `DebugView` links and node meshes use it.
- `view.renderer` exposes the `WebGLRenderer` so tests can read `renderer.info.memory`.
- The character plane in `addCharacter` overrides its `uv` attribute by vertex index: 0.137 `PlaneGeometry` keeps the r89 vertex order (top-left, top-right, bottom-left, bottom-right). Do not reorder those four UV pairs.
- The sky example module lives outside `three.module.js`: `build:client` copies `Sky.js` to `client/js/` and both import maps alias `three/examples/jsm/objects/Sky.js` to it.
- The sky's shader reads its direction from the world position around the origin, so the dome is scaled huge (`SKY_SCALE`) and `renderOrder = 1` draws it after the opaque scene: the depth test then discards covered fragments instead of running the scattering shader over every pixel.
- `client/img/waternormals.jpg` is the three.js example water normal map (MIT); see [water.md](water.md).
- The sky shader outputs HDR values, so the renderer tone-maps (ACES, `SKY_EXPOSURE` 0.5); other materials set `toneMapped = false` or their authored colours would be washed out.
- `SUN_DIRECTION` is one fixed world direction shared by the sky uniform and the directional light: that is what puts one hemisphere in daylight and the other at night. The light itself is placed relative to the player so the shadow camera follows them; only its direction is global. Terrain is shaded (`MeshLambertMaterial`), so it reacts to that light.

