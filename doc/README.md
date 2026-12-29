# Project documentation index

- [three_client.md](three_client.md) — **Client Three.js dependency (npm three 0.137)**
  Non-obvious constraints: why `@types/three` is pinned, view interfaces (`TreeView`/`View`) and composition, shared index attributes, resource disposal and shared block material, character plane UV order, Sky dome and tone mapping, fixed sun direction.
- [typecheck.md](typecheck.md) — **Type-checking and building the TypeScript sources (strict mode)**
  Commands to type-check without emitting, build, count errors compactly, and find untyped escapes.
- [water.md](water.md) — **Water surface (sea level)**
  Transparent water tiles mirroring the terrain block tree at `Planet.seaLevel`, dry-block skip, shore depth clipping, shared shader material with a normal map and vertex waves.
- [terrain.md](terrain.md) — **Terrain blocks: refinement and unloading**
  How `updateTerrain` loads/unloads blocks and why a far node must still visit its children to unrefine (issue #19).
- [terrain_textures.md](terrain_textures.md) — **Terrain textures (#22)**
  Palette colour → terrain type, CC0 sources, radius-scaled tiling, two-type blending, variants per type, shader pitfalls.
- [map_assets.md](map_assets.md) — **World maps (colour and height)**
  Release/debug map files and the `--debug` flag, planet size 300/100 with scaled altitude, seamless 3×2 layout, geometry-derived cube-edge pairing and the seam tool's rules.
- [altitude_sampling.md](altitude_sampling.md) — **Altitude sampling (bilinear)**
  Why the sampler interpolates the four pixels around a sample, the clamping that keeps it inside its square, and why client and server copies must change together.
- [running.md](running.md) — **Running the app locally**
  HTTP on `PORT` vs WebSocket on `8020`, why `http://…:8020/debug.html` 404s, build before serving, screenshotting the page.
- [tests.md](tests.md) — **End-to-end tests (Playwright)**
  How the suite runs and is split, rerun only the relevant specs, headed run for the real GPU, startup pitfalls (`TEST_HTTP_PORT`, stale server, built JS).
- [tests_probes.md](tests_probes.md) — **Reading game state out of a test**
  Hold the view with `page.route`, ignore server broadcasts, per-frame jump sampling, terrain waits, temporary `.mjs` probe beside a built module, ANSI in child stdout.
- [tests_flaky.md](tests_flaky.md) — **Intermittent test failures**
  A spec that passes alone and fails in a long run: prove it is the budget, raise the poll or narrow the spec, delete what cannot be stable, stash to tell fixture from regression.
- [game_loop.md](game_loop.md) — **Game loop and state broadcast**
  Frame pacing shared across client and server copies, why idle clients receive no `updateState`, why gravity skips grounded characters.
- [scene_view.md](scene_view.md) — **Scene data and view**
  Updates land before the view exists: `Character.model` is null until setup, `view.ready` gates the view.
- [work_queue.md](work_queue.md) — **Open work (backlog)**
  GitHub issues and local tasks, with the one-liner to list the issues.

