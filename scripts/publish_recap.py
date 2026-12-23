"""Publish job: turn an approved recap issue into an entry in data/recaps.json.

Reads the issue from the GitHub event file. Everything above the line
'<!-- recap starts below -->' is instructions and is dropped; the issue title
becomes the recap title. The marker '<!-- recap:YEAR-WEEK -->' says which week it is.
"""
import datetime, json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
event = json.load(open(os.environ["GITHUB_EVENT_PATH"]))
issue = event["issue"]
body = issue.get("body") or ""
m = re.search(r"<!-- recap:(\d{4})-(\d+) -->", body)
if not m:
    sys.exit("This issue has no recap marker; nothing to publish.")
year, week = int(m.group(1)), int(m.group(2))
text = body.split("<!-- recap starts below -->", 1)[-1]
text = re.sub(r"<!--.*?-->", "", text, flags=re.S).strip()
title = re.sub(r"^\s*Recap draft:\s*", "", issue["title"]).strip()

pool = json.load(open(os.path.join(ROOT, "data", "pool.json")))
season = next(s["season"] for s in pool["seasons"] if s["year"] == year)
path = os.path.join(ROOT, "data", "recaps.json")
recaps = [r for r in json.load(open(path)) if not (r["year"] == year and r["week"] == week)]
recaps.append({"season": season, "year": year, "week": week, "title": title,
               "date": datetime.date.today().strftime("%b %-d, %Y"), "body": text})
recaps.sort(key=lambda r: (r["year"], r["week"]))
json.dump(recaps, open(path, "w"), indent=1)
print(f"Published {season} week {week}: {title}")
