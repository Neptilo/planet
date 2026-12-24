# Scene data and view

Scene data exists before the view does: server updates received while the view is not set up must
land in the scene data, then reach the view once it is.

- `Character.model` is `null` until the view is set up; check it before touching the Three object
  (`UserView.update`, `onBalloonImgLoad`).
- Scene entry points take `view.ready` into account: `Scene.createCharacter` attaches a model
  straight away only when it is true, and `Scene.makeWorld` attaches every model and calls
  `view.onPlayerSetup` once the altitude map has loaded.
- `updateState` skips ids the scene does not know rather than crashing.
- Test recipe for the pre-view window: [tests.md](tests.md).
