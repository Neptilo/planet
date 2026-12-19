# Open work (backlog)

There is no local task file: open work lives in the GitHub issues of `Neptilo/planet` (labels `bug`, `enhancement`, `task`). List them with titles, labels and a body excerpt:

```
curl -s "https://api.github.com/repos/Neptilo/planet/issues?state=open&per_page=50" | python -c "import json,sys
for i in json.load(sys.stdin): print(i['number'], '|', i['title'], '|', ','.join(l['name'] for l in i['labels']), '|', (i.get('body') or '')[:250].replace('\n',' '))"
```

Single issue with comments: `curl -s "https://api.github.com/repos/Neptilo/planet/issues/<n>"` and `.../issues/<n>/comments`.
