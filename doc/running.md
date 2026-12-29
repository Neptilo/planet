# Running the app locally

`npm run server` starts `server/js/main.js`, which listens on **two** ports:

- **HTTP** on `PORT` (default 80) serving `client/` statically, so the game is `http://127.0.0.1/` and
  the debug view is `http://127.0.0.1/debug.html`. Port 80 is often taken by another local web
  server, so set `PORT=8090` and use `http://127.0.0.1:8090/debug.html`.
- **WebSocket** on a fixed `8020`, which the client dials as `ws://<hostname>:8020` (`Network.ts`).
  Port `8020` serves no HTTP: requesting `http://127.0.0.1:8020/debug.html` answers `Cannot GET`.

`npm run build` must run first; the server serves the emitted `client/js`, not the TypeScript.

- `node server/js/main.js --debug` or `DEBUG=1` selects the debug maps and the small planet (see
  [map_assets.md](doc/map_assets.md)).
- To drive the page headfully and screenshot it, use the repo's `playwright` module rather than a
  global one: a script under `tools/` resolves it with `require('playwright')`, but one in a temp
  directory does not (`MODULE_NOT_FOUND`).
- The server prints `Altitude map loaded` once the planet's map is in; a page that renders black is
  usually a stale build, not a missing map.
- `EADDRINUSE` on `:8020` means an earlier server is still running: stop it before starting another.
