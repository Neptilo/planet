# Altitude sampling

`Game.getAltitudeFromUv` (both `client/ts/Game.ts` and `server/ts/Game.ts`) reads `img/altitude.png`
bilinearly: the map is a 3×2 grid of S-pixel squares, `sampleAltitudeMap` maps a square UV to pixel
coordinates `(S - 1) * uv` and weights the four pixels around the sample.

- The sample is clamped inside the square and the far pixel too (`x1 = min(x0 + 1, S - 1)`), so a
  sample near a border reads its own square's last pixel, never the neighbouring cube face. A square
  is read from its own first pixel to its own last.
- The mesh vertices and the collision test both sample the same function, so terrain and ground
  altitude vary continuously instead of stepping at pixel edges. Release S=256, debug S=512 (see
  [map_assets.md](map_assets.md)).
- The server owns collision: `Character.groundAltitude` comes from the same function, so both copies
  must change together or client and server disagree about the ground.
