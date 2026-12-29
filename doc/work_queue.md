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
- Subpixel altitude sampling: `getAltitudeFromUv` reads one pixel, so mesh and collision step at pixel edges; see [altitude_sampling.md](altitude_sampling.md).
