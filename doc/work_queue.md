# Open work (backlog)

Some open work lives in the GitHub issues of `Neptilo/planet` (labels `bug`, `enhancement`, `task`); some are listed at the bottom of this file. List the issues with titles and labels:

```
gh issue list --repo Neptilo/planet --state open --limit 50
```

Single issue with its body and comments: `gh issue view <n> --repo Neptilo/planet` and `--comments`. If `gh` is not logged in (`gh auth login`), fall back to the anonymous API:

```
curl -s "https://api.github.com/repos/Neptilo/planet/issues?state=open&per_page=50" | python -c "import json,sys
for i in json.load(sys.stdin): print(i['number'], '|', i['title'], '|', ','.join(l['name'] for l in i['labels']), '|', (i.get('body') or '')[:250].replace('\n',' '))"
```

Single issue with comments: `curl -s "https://api.github.com/repos/Neptilo/planet/issues/<n>"` and `.../issues/<n>/comments`.

## Local tasks

- Factor code used in both server and client into a common folder.
- `tests/water.spec.ts` › a dry block gets no water tile fails: its `DRY_BLOCK` fixture (id 18, square [0, 0] block [2, 2]) lies below sea level on the release map (lowest sample −5.97), so the block legitimately gets a water tile. The fixture needs a genuinely dry block, not the code a fix.
- Make the timing-sensitive specs robust, or delete a case that cannot be made reliable: `terrain.spec.ts` › terrain blocks far from the player are not left refined passes alone (~6 s) and times out behind a long run (>15 s). Raise the poll budget against terrain work actually still queued, or drop the case.
