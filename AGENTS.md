# Planet

**Planet** is a WebGL/Three.js multiplayer game with a Node.js server.

## Project documentation

All permanent project knowledge lives under `doc/`.

**Start here:** [`doc/README.md`](doc/README.md), the guide to permanent project documentation: topic folders, each described, plus the cross-cutting docs at the root.

## Client and server keep parallel scene models

`client/ts/scene/` and `server/ts/scene/` both define `Planet`, `Character` and `Scene`, but they are separate implementations. A shared field or constant (character speeds, sizes, planet radius, altitude range) must be changed in both copies.

## Code formatting

New and edited HTML/CSS/TS must remain human-readable and follow the indentation style and tab size used by neighboring files.
