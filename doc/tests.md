# End-to-end tests (Playwright)

One spec per topic, sharing `tests/helpers.ts` (types, `openGame`, `readScene`, `angularDistance`, `ignoreServerStateUpdates`, `countStateUpdates`, `pageErrors`, `waitForTerrainTasks`, `movePlayerTo`). Run with `npm test`; `playwright.config.ts` starts `npm run build && node server/js/main.js` as the web server on `http://127.0.0.1:<TEST_HTTP_PORT>` (default 8090, see below). Tests import the built client modules from `/js/...` inside `page.evaluate` and read `Scene` state.

- `tests/world.spec.ts` — world loading, player spawn, scene data received before the view is ready.
- `tests/movement.spec.ts` — move, turn, jump.
- `tests/network.spec.ts` — state-update cadence, multiplayer join/leave.
- `tests/ui.spec.ts` — chat balloon, camera zoom.
- `tests/terrain.spec.ts` — terrain refinement and block resource release.
- `tests/terrain_textures.spec.ts` — each terrain type renders its own texture colour, read back with `readPixels`; see [terrain_textures.md](terrain_textures.md).
- `tests/water.spec.ts` — sea-level water tiles: wet/dry block, tile radius, refinement, unload.
- `tests/sky.spec.ts` — sky and terrain brightness on the day vs night side, read back with `readPixels`.
- `tests/maps.spec.ts` — map tools round-trip and resize, release/debug planet scale and map, run without a browser page.
- `tests/altitude.spec.ts` — subpixel altitude sampling: bilinear value, no step across a pixel edge, and the server copy agreeing with the client; see [altitude_sampling.md](altitude_sampling.md).

- **After an edit, rerun only the specs covering the code you touched** (`npx playwright test tests/<topic>.spec.ts`). The full suite takes 1.5–3 min.
- The config sets `headless: false`: headless Chromium renders WebGL in software (SwiftShader), where the sky shader drops the frame rate to ~11 fps and the timing-sensitive tests fail; headed, the real GPU holds 60 fps. A run without a display needs a virtual framebuffer.
- The test server listens on `TEST_HTTP_PORT` (default 8090, passed as `PORT` to `server/ts/Server.ts`), so it avoids port 80, often held by another local web server: `reuseExistingServer` would otherwise adopt that unrelated site and the `/js/...` imports fail.
- A node server left over from an interrupted run keeps its ports and characters, so the next run fails with `EADDRINUSE` on `:8020` or sees a stale count: stop the leftover server before rerunning (recipe: `~/dev/doc/local_tooling.md`).
- `Process from config.webServer was not able to start. Exit code: 3221225794` is a transient spawn failure: rerun the same command (check the test port first).
- Tests load the built JS, not the TS. The `webServer` entry runs `npm run build` itself, so no separate build is needed unless `reuseExistingServer` picks up a server already listening — then rebuild by hand before running the suite.
- A `404 (Not Found)` console message per page load is the browser asking for `/favicon.ico`, which the server does not serve: benign, not a missing asset.
- A full `npx playwright test` takes 1.5 to 3 min: run it in the background rather than waiting on it in the foreground (recipe: `~/dev/doc/local_tooling.md`).
- A stub that fails to type-check makes the `webServer` exit 2 before any test runs: `if (mesh && false)` narrows `mesh` to `never`; write `void mesh` or drop the call instead.

Intermittent failure, or a value to read out of the page or the server: see [tests_flaky.md](tests_flaky.md) and [tests_probes.md](tests_probes.md).
