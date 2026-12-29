# Reading game state out of a test

How a Playwright test gets a value the page does not expose: hold the view, drive the page, or read
the server module in Node. Map ids, pixels and altitudes in a fixture go stale with the maps: derive
them from the planet the server loaded rather than pasting a value.

- To test the scene before its view exists, hold `img/altitude.png` with `page.route`
  (`holdViewSetup` in `world.spec.ts`; `img/altitude_debug.png` in debug mode): the planet waits for
  that image before `Scene.makeWorld`, so `Scene.objects` fills while `view.ready` stays false.
  Release the route to let the view set up; without it the page blocks on the image and the release
  poll never resolves.
- The server owns character position, altitude and actions; a test that moves the player client-side
  must ignore the broadcast it would otherwise overwrite (`ignoreServerStateUpdates`). Broadcast
  pacing and filtering: see [game_loop.md](game_loop.md).
- A jump lasts ~400 ms: a Node round-trip poll (`expect.poll`) can miss the peak. Record the value
  per frame with `requestAnimationFrame` in the page and poll that.
- Terrain checks wait for `Game.taskList` to empty plus 2 s for the next render before reading the
  scene or `view.renderer.info.memory` (`waitForTerrainTasks` in `helpers.ts`).
- A probe into a built module runs as a file, never through `node -e`: the server's
  `scene/Planet.js` reads its altitude map relative to `dirname(process.argv[1])`, which `node -e`
  leaves undefined (`ERR_INVALID_ARG_TYPE`). Write a temporary `.mjs` beside the built module and
  run that (`tests/maps.spec.ts`, `tests/altitude.spec.ts`).
- The client's built modules import `window` at load time (`Network.ts` builds its WebSocket URL
  from `location`), so they only load inside the page: import them through `page.evaluate`, as the
  helpers do. The server's own modules load in Node.
- Playwright colours a child process's stdout even through `execFileSync`: a value printed by
  `node` arrives wrapped in ANSI escapes and `Number()` on it gives `NaN`. Strip
  `\u001b\[[0-9;]*m` before parsing, and set `FORCE_COLOR=0`, `NO_COLOR=1` on the child env.

Running the suite, its spec list and its startup pitfalls: see [tests.md](tests.md). Intermittent
failures: see [tests_flaky.md](tests_flaky.md).
