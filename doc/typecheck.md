# Type-checking the TypeScript sources

Both projects compile with `strict` enabled in their `tsconfig.json`. Build output goes to `client/js` and `server/js`, which are gitignored; never edit or commit them.

- Type-check without emitting: run the repo-local compiler from the workspace root, once per project: `./node_modules/.bin/tsc -p client/tsconfig.json --noEmit` and `./node_modules/.bin/tsc -p server/tsconfig.json --noEmit`. Run `npm ci` first if `node_modules` is missing. Call the repo-local `tsc` rather than `npx tsc`: it is faster and adds no npm notices to the output.
- Tests and `playwright.config.ts` have their own project: `./node_modules/.bin/tsc -p tsconfig.json` (noEmit is in the file). Specs import the built client modules through a typed URL variable (`const url: string = '/js/...'`), not a literal path, or tsc reports TS2307.
- Full build (type-check + copy Three.js): `npm run build` (client and server), or `npm run build:client` / `npm run build:server` for one side.
- Count errors compactly when the output is long: append `2>&1 | grep -c 'error TS'` to the `tsc` command, or `cut -c1-160` to keep one line per error.
- Find remaining untyped escapes (skips the word "any" in comments): `grep -rnE '(:|as|<)\s*any\b|any\[\]|@ts-ignore|@ts-expect-error' --include='*.ts' client/ts server/ts`.
