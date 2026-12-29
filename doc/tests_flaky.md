# Intermittent test failures

A spec that passes alone and fails inside a longer run is usually slow environment, not a broken
feature: prove which before changing anything.

- Rerun the failing spec alone (`npx playwright test tests/<topic>.spec.ts -g "<title>"`). Terrain specs
  that rebuild blocks get much slower behind a long run: raise the poll budget against work still
  queued, or narrow the spec to the blocks it checks.
- A spec that cannot be made reliable — no observable signal to wait on — is deleted rather than left
  failing: a red suite hides the next real regression.
- Before blaming the change under test, stash it and rerun the spec on the untouched tree
  (`git stash push -- <files>` … `git stash pop`). A failure that survives the stash belongs to the
  fixture or the environment; record it in [work_queue.md](work_queue.md).

Reading a value out of the page or the server: see [tests_probes.md](tests_probes.md). Running the
suite: see [tests.md](tests.md).
