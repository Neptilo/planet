# Altitude sampling

`Game.getAltitudeFromUv` (both `client/ts/Game.ts` and `server/ts/Game.ts`) reads one pixel of
`img/altitude.png`: the map is a 3×2 grid of S-pixel squares, and a square is read
`S * square + round((S - 1) * uv)`.

- Rounding is what makes the altitude constant over a whole pixel. The mesh vertices and the
  collision test both step at pixel edges, which shows as blocky ground once blocks refine. Release
  S=256, debug S=512 (see [map_assets.md](map_assets.md)).
- Subpixel sampling interpolates between the four pixels around the sample, clamped inside the square
  (`x1 = min(x0 + 1, S - 1)`) so a sample near a border never reads the neighbouring cube face.
- The server owns collision: `Character.groundAltitude` comes from the same function, so both copies
  must change together or client and server disagree about the ground.
