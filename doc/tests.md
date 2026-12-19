# End-to-end tests (Playwright)

`tests/regression.spec.ts`, run with `npm test`; `playwright.config.ts` starts `npm run build && node server/js/main.js` as the web server on `http://127.0.0.1`. Tests import the built client modules from `/js/...` inside `page.evaluate` and read `Scene` state.

- The server owns character position, altitude and actions and broadcasts them in `updateState` (~45 ms). A test that moves the player client-side must ignore those messages (wrap `window.WebSocket` in `addInitScript`); a constant shared with the server lives in both scene copies, see [AGENTS.md](../AGENTS.md).
- A jump lasts ~400 ms: a Node round-trip poll (`expect.poll`) can miss the peak. Record the value per frame with `requestAnimationFrame` in the page and poll that.
- `npm run build` must have run since the last source edit: tests load the built JS, not the TS.
- A full `npx playwright test` takes about 1 min.
