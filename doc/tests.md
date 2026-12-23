# End-to-end tests (Playwright)

`tests/regression.spec.ts` (routine checks of the main features) and `tests/terrain.spec.ts` (terrain refinement and block resource release), sharing `tests/helpers.ts` (types, `openGame`, `readScene`, `ignoreServerStateUpdates`, `pageErrors`). Run with `npm test`; `playwright.config.ts` starts `npm run build && node server/js/main.js` as the web server on `http://127.0.0.1`. Tests import the built client modules from `/js/...` inside `page.evaluate` and read `Scene` state.

- The server owns character position, altitude and actions and broadcasts them in `updateState` (~45 ms). A test that moves the player client-side must ignore those messages (`ignoreServerStateUpdates` wraps `window.WebSocket` in `addInitScript`); a constant shared with the server lives in both scene copies, see [AGENTS.md](../AGENTS.md).
- A jump lasts ~400 ms: a Node round-trip poll (`expect.poll`) can miss the peak. Record the value per frame with `requestAnimationFrame` in the page and poll that.
- Terrain checks wait for `Game.taskList` to empty plus 2 s for the next render before reading the scene or `view.renderer.info.memory`.
- `playwright.config.ts` reuses an existing server (`reuseExistingServer`). A node server left over from an interrupted run keeps the ports 80/8020 and keeps its characters, so the multi-player test sees a stale count: find its PID with `netstat -ano | grep LISTENING | grep ":80 "` and kill it with `taskkill //PID <pid> //F` before running the suite.
- Tests load the built JS, not the TS. The `webServer` entry runs `npm run build` itself, so no separate build is needed unless `reuseExistingServer` picks up a server already listening — then rebuild by hand before running the suite.
- A full `npx playwright test` takes about 1.2 min, longer than the 60 s foreground cap: see the detached-run recipe in `~/dev/doc/local_tooling.md`.
