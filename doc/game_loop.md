# Game loop and state broadcast

Constraints and reasons behind the shared frame pace and the state broadcast; the mechanism itself
lives in `client/ts/Game.ts`, `server/ts/Game.ts` and `server/ts/Network.ts`.

- Change `FRAME_DURATION` in both `Game.ts` copies: the client renders and the server simulates at
  the same pace, and a shared constant lives in both (see [AGENTS.md](../AGENTS.md)).
- The client keeps the remainder of a frame's time across display frames; dropping it would make a
  display slightly faster than the simulation miss every other frame.
- Gravity applies only above ground altitude. Otherwise a standing character's vertical velocity
  oscillates every tick, its broadcast state never repeats, and idle clients would keep receiving
  `updateState` forever.
