"""Tuesday job: draft the recap for the latest complete week.

Writes recap_draft.md and sets GitHub Actions outputs:
  ready=true|false, key=<year>-<week>, title=<title>
If ANTHROPIC_API_KEY is set, Claude writes the recap in the style of the samples in
recap_style/. Otherwise a plain template recap is produced from the same facts.
"""
import glob, json, os, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MODEL = os.environ.get("RECAP_MODEL", "claude-sonnet-5-5")
NOT_IN_HISTORY = {"Zach & Molly", "Brian"}


def output(**kw):
    path = os.environ.get("GITHUB_OUTPUT")
    lines = [f"{k}={v}" for k, v in kw.items()]
    if path:
        with open(path, "a") as f:
            f.write("\n".join(lines) + "\n")
    print("\n".join(lines))


def member_stats(s, upto):
    out = []
    for name in s["members"]:
        picks = [p for p in s["picks"] if p["member"] == name]
        weekly = [sum(1 for p in picks if s["teams"][p["team"]]["results"][i] == "W") for i in range(upto)]
        out.append({"name": name, "weekly": weekly, "total": sum(weekly),
                    "teams": {p["team"]: s["teams"][p["team"]]["results"][upto - 1] or "bye" for p in picks},
                    "records": {p["team"]: "-".join(str(s["teams"][p["team"]]["results"][:upto].count(x)) for x in "WL") for p in picks}})
    return out


def ranks(ms, key):
    vals = sorted((key(m) for m in ms), reverse=True)
    return {m["name"]: vals.index(key(m)) + 1 for m in ms}


def facts_ranks(ms):
    now = ranks(ms, lambda m: m["total"])
    top = [m for m in ms if now[m["name"]] == 1]
    key = lambda m: sorted((int(r.split("-")[0]) for r in m["records"].values()), reverse=True)
    if len(top) > 1:
        best = max(key(m) for m in top)
        for m in top:
            if key(m) != best:
                now[m["name"]] = 2
    return now


def facts(pool, s, w):
    ms = member_stats(s, w)
    now = ranks(ms, lambda m: m["total"])
    tiebreak_note = None
    top = [m for m in ms if now[m["name"]] == 1]
    if len(top) > 1:  # tiebreak: best NFL team's wins, then second-best, then third
        key = lambda m: sorted((int(r.split("-")[0]) for r in m["records"].values()), reverse=True)
        top.sort(key=key, reverse=True)
        if s["year"] >= 2025:  # from 2025-26 on, the playoffs break a tie for first
            tiebreak_note = ("Tied for first after week 18: whoever's team goes furthest in the playoffs takes the title."
                             if w >= s["weeks"] else None)
        elif key(top[0]) != key(top[1]):
            final = w >= s["weeks"]
            if final:  # the tiebreaker only decides first place after week 18
                for m in top[1:]:
                    now[m["name"]] = 2
                tiebreak_note = f"{top[0]['name']} wins the title on the tiebreaker (best NFL team: {key(top[0])[0]} wins)."
            else:
                tiebreak_note = f"Tied for first; {top[0]['name']} would win the tiebreaker right now (best NFL team: {key(top[0])[0]} wins). It only counts after week 18."
    prev = ranks(ms, lambda m: sum(m["weekly"][:-1])) if w > 1 else now
    table = sorted(({"name": m["name"], "rank": now[m["name"]], "wins": m["total"], "this_week": m["weekly"][-1],
                     "move": prev[m["name"]] - now[m["name"]], "teams_this_week": m["teams"], "team_records": m["records"]}
                    for m in ms), key=lambda x: (x["rank"], x["name"]))
    best = max(m["weekly"][-1] for m in ms)
    # season-best and all-time weekly context
    zero_streaks = {}
    for m in ms:
        run = 0
        for x in m["weekly"]:
            run = run + 1 if x == 0 else 0
        if run >= 2:
            zero_streaks[m["name"]] = run
    past = [x for x in pool["seasons"] if x["year"] < s["year"]]
    champs = []
    for x in past:
        xs = member_stats(x, x["weeks"])
        r = facts_ranks(xs)
        champs.append({"season": x["season"], "champion": [m["name"] for m in xs if r[m["name"]] == 1], "wins": max(m["total"] for m in xs)})
    return {
        "season": s["season"], "week": w, "tiebreak": tiebreak_note, "weeks_left": s["weeks"] - w,
        "standings": table,
        "top_week": {"wins": best, "who": [m["name"] for m in ms if m["weekly"][-1] == best]},
        "shut_out": [m["name"] for m in ms if m["weekly"][-1] == 0 and any(v != "bye" for v in m["teams"].values())],
        "perfect_week": [m["name"] for m in ms if m["weekly"][-1] == 3],
        "biggest_climb": (lambda up: {"who": [r["name"] for r in up if r["move"] == up[0]["move"]], "spots": up[0]["move"], "rank": up[0]["rank"]} if up else None)(
            sorted((r for r in table if r["move"] > 0), key=lambda r: -r["move"])),
        "zero_win_streaks": zero_streaks,
        "past_champions": champs,
        "fun_facts": [t for _, t in fun_facts(pool, s, w)[:8]],
    }


# ---------- fun facts ----------
def season_weeks(s, upto):
    """Per member: list of (wins, played) for each week 1..upto; played = any of their teams had a game."""
    out = {}
    for name in s["members"]:
        teams = [p["team"] for p in s["picks"] if p["member"] == name]
        out[name] = [(sum(s["teams"][t]["results"][i] == "W" for t in teams),
                      any(s["teams"][t]["results"][i] for t in teams)) for i in range(upto)]
    return out


def owner_of(s, team):
    return next((p["member"] for p in s["picks"] if p["team"] == team), None)


def tag(s, team):
    o = owner_of(s, team)
    return f"{team} ({o})" if o else f"{team} (unpicked)"


def record(results):
    w, l, t = results.count("W"), results.count("L"), results.count("T")
    return f"{w}-{l}" + (f"-{t}" if t else "")


def fun_facts(pool, s, w):
    """Candidate fun facts as (score, text); higher score = more interesting."""
    facts = []
    wk = season_weeks(s, w)
    members = [m for m in s["members"] if m not in NOT_IN_HISTORY]
    left = s["weeks"] - w
    played = {m: [x for x, p in wk[m] if p] for m in members}

    # this week, league-wide
    this = {m: wk[m][-1][0] for m in members if wk[m][-1][1]}
    def clean(i):
        vals = [wk[m][i][0] for m in members if wk[m][i][1]]
        return vals and 3 not in vals and 0 not in vals
    if w >= 3 and clean(w - 1) and not any(clean(i) for i in range(w - 1)):
        facts.append((7, "First week of the year without a 3-for-3 or an 0-for-3 team."))
    n3 = sum(v == 3 for v in this.values()); n0 = sum(v == 0 for v in this.values())
    if n3 >= 3:
        facts.append((6, f"{n3} people went 3-for-3 this week, the most of any week this season." if all(
            sum(wk[m][i][0] == 3 for m in members) < n3 for i in range(w - 1)) else f"{n3} people went 3-for-3 this week."))
    if n0 >= 3:
        facts.append((6, f"{n0} people went 0-for-3 this week."))

    # season-long patterns (need a few weeks to mean anything)
    if w >= 4:
        for k, label in [(1, "a 1-win week"), (2, "a 2-win week"), (0, "a winless week"), (3, "a 3-for-3 week")]:
            missing = [m for m in members if k not in played[m]]
            if len(missing) == 1:
                facts.append((6 if k in (1, 2) else 5, f"{missing[0]} is the only one without {label} this season."))
        middle = [m for m in members if not ({0, 3} & set(played[m]))]
        if len(middle) == 1:
            facts.append((7, f"{middle[0]} is the only one with no perfect or winless weeks: just 1s and 2s."))
        extremes = [m for m in members if set(played[m]) <= {0, 3}]
        for m in extremes:
            facts.append((7, f"{m} has only had 3-win or 0-win weeks this season. All or nothing."))
        for m in members:
            run, last = 0, None
            for x in reversed(played[m]):
                if last is None or x == last: run, last = run + 1, x
                else: break
            if run >= 3 and last in (1, 2, 3):
                facts.append((5 + (run >= 4), f"{m} has won exactly {last} every week for {run} straight weeks."))
        best3 = max(played[m].count(3) for m in members)
        top3 = [m for m in members if played[m].count(3) == best3]
        if best3 >= 2 and len(top3) <= 2:
            facts.append((4, f"{names(top3)} {'leads' if len(top3) == 1 else 'lead'} with {best3} perfect weeks."))

    # last five weeks
    if w >= 6:
        last5 = {m: sum(x for x, _ in wk[m][-5:]) for m in members}
        hot = max(last5.values()); hot_m = [m for m in members if last5[m] == hot]
        dd = [m for m in members if last5[m] >= 10]
        if dd and len(dd) <= 3:
            facts.append((6, f"{names(dd)} {'is the only one' if len(dd) == 1 else 'are the only ones'} with double-digit wins over the last five weeks."))
        elif len(hot_m) <= 2:
            facts.append((4, f"{names(hot_m)} {'has' if len(hot_m) == 1 else 'have'} the most wins over the last five weeks ({hot})."))
        cold = min(last5.values()); cold_m = [m for m in members if last5[m] == cold]
        if len(cold_m) == 1 and cold <= 4:
            facts.append((4, f"{cold_m[0]} has just {cold} wins over the last five weeks."))

    # NFL teams: first wins, unbeaten/winless, streaks
    for team, t in s["teams"].items():
        r = [x for x in t["results"][:w] if x]
        if t["results"][w - 1] == "W" and r.count("W") == 1 and len(r) >= 4:
            facts.append((7, f"First win of the season for the {tag(s, team)}, at game {len(r)}."))
    if w <= 5:
        unbeaten = [tag(s, t) for t, v in s["teams"].items() if v["results"][:w].count("W") and not set(x for x in v["results"][:w] if x) - {"W"}]
        winless = [tag(s, t) for t, v in s["teams"].items() if not v["results"][:w].count("W") and [x for x in v["results"][:w] if x]]
        if unbeaten: facts.append((6, f"Still unbeaten: {names(unbeaten)}."))
        if winless: facts.append((6, f"Still winless: {names(winless)}."))
    else:
        streaks = []
        for team, t in s["teams"].items():
            r = [x for x in t["results"][:w] if x]
            if not r: continue
            last, run = r[-1], 0
            for x in reversed(r):
                if x == last: run += 1
                else: break
            if last in "WL" and run >= 5:
                streaks.append((run, last, team))
        for kind in ("W", "L"):
            top = sorted((x for x in streaks if x[1] == kind), reverse=True)[:2]
            if top:
                facts.append((5 + (top[0][0] >= 7), f"Longest {'winning' if kind == 'W' else 'losing'} streak{'s' if len(top) > 1 else ''}: " +
                              "; ".join(f"{tag(s, t)}, {n} straight" for n, _, t in top) + "."))

    # preseason win totals (Pro Football Reference): biggest surprise and letdown among drafted teams
    if w >= 6 and s.get("oddsSource"):
        diffs = []
        for p in s["picks"]:
            t = s["teams"][p["team"]]
            if t.get("exp") is None: continue
            r = [x for x in t["results"][:w] if x]
            if not r: continue
            pace = r.count("W") / len(r) * 17
            diffs.append((pace - t["exp"], p["team"], p["member"], t["exp"], record(r)))
        if diffs:
            hi, lo = max(diffs), min(diffs)
            src = f"([Pro Football Reference]({s['oddsSource']}))"
            if hi[0] >= 3:
                facts.append((6, f"Biggest surprise: {hi[2]}'s {hi[1]} are {hi[4]} after a preseason win total of {hi[3]:g} {src}."))
            if lo[0] <= -3:
                facts.append((6, f"Biggest letdown: {lo[2]}'s {lo[1]} are {lo[4]} after a preseason win total of {lo[3]:g} {src}."))

    # record watch (complete seasons only, history members only)
    past = [x for x in pool["seasons"] if x["year"] < s["year"]]
    if past and w >= 6:
        totals = []
        for x in past:
            for m in x["members"]:
                if m in NOT_IN_HISTORY: continue
                tw = sum(x["teams"][p["team"]]["results"].count("W") for p in x["picks"] if p["member"] == m)
                totals.append((tw, m, x["season"]))
        lo, hi = min(totals), max(totals)
        for m in members:
            cur = sum(x for x, _ in wk[m])
            pace = round(cur / w * s["weeks"])
            if pace < lo[0] and left:
                facts.append((8, f"{m} is on pace for about {pace} wins, which would undercut the all-time low of {lo[0]} ({lo[1]}, {lo[2]})."))
            elif cur + 3 * left < lo[0] and left:
                pass
            if pace > hi[0] and left:
                facts.append((8, f"{m} is on pace for about {pace} wins, which would beat the all-time high of {hi[0]} ({hi[1]}, {hi[2]})."))
        # worst first-round pick
        n = len(s["members"])
        firsts_hist = [(x["teams"][p["team"]]["results"].count("W"), p["team"], x["season"]) for x in past for p in x["picks"] if p["pick"] <= n and p["member"] not in NOT_IN_HISTORY]
        if firsts_hist:
            rec = min(firsts_hist)[0]; times = sum(f[0] == rec for f in firsts_hist)
            cur = sorted((s["teams"][p["team"]]["results"][:w].count("W"), p["pick"], p["team"], p["member"]) for p in s["picks"] if p["pick"] <= n)
            wins, pk, team, who = cur[0]
            if wins <= rec and left:
                exp = s["teams"][team].get("exp")
                others = [c for c in cur[1:] if c[0] <= rec]
                lead = (f"{who}'s {team} (pick {pk}) are on track to be the worst first-round pick of all time at "
                        if wins < rec else f"{who}'s {team} (pick {pk}) are flirting with the worst first-round season ever at ")
                facts.append((9, lead + record([x for x in s['teams'][team]['results'][:w] if x]) +
                              f". The fewest wins by a first-rounder in a full season is {rec}" + (f" ({times} times)." if times > 1 else ".") +
                              (f" {names([c[2] for c in others])} {'is' if len(others) == 1 else 'are'} at or below that too." if others else "") +
                              (f" Their preseason win total was {exp:g} ([Pro Football Reference]({s.get('oddsSource')}))." if exp and s.get("oddsSource") else "")))
    facts.sort(key=lambda f: -f[0])
    # don't repeat a letdown team that the first-round-pick fact already covers
    firsts = " ".join(t for sc, t in facts if sc == 9)
    facts = [(sc, t) for sc, t in facts if not (t.startswith("Biggest letdown") and t.split("'s ")[1].split(" are ")[0] in firsts)]
    seen, out = set(), []
    for sc, text in facts:
        if text not in seen:
            seen.add(text); out.append((sc, text))
    return out


def ordinal(n):
    return f"{n}{'th' if 10 <= n % 100 <= 20 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')}"


def names(a):
    return a[0] if len(a) == 1 else ", ".join(a[:-1]) + " and " + a[-1]


def template(f):
    st = f["standings"]
    lead = [r for r in st if r["rank"] == 1]
    nxt = next((r for r in st if r["rank"] > 1), None)
    left = f["weeks_left"]
    lines = [f"Week {f['week']} is in the books with {left} week{'s' if left != 1 else ''} to go.", ""]
    if len(lead) > 1:
        top = f"{names([r['name'] for r in lead])}, tied at {lead[0]['wins']} wins."
    elif nxt:
        gap = lead[0]["wins"] - nxt["wins"]
        top = f"{lead[0]['name']} at {lead[0]['wins']} wins, " + (f"{gap} ahead of {nxt['name']}." if gap else f"ahead of {nxt['name']} on the tiebreaker.")
    else:
        top = f"{lead[0]['name']} at {lead[0]['wins']} wins."
    lines.append(f"- **Top of the table:** {top}" + (f" {f['tiebreak']}" if f.get("tiebreak") else ""))
    lines.append(f"- **Perfect week:** {names(f['perfect_week'])} went 3-for-3." if f["perfect_week"] else "- **Perfect week:** no one went perfect.")
    lines.append(f"- **Shut out:** {names(f['shut_out'])}." if f["shut_out"] else "- **Shut out:** nobody this week.")
    c = f.get("biggest_climb")
    lines.append(f"- **Biggest climb:** {names(c['who'])}, up {c['spots']} to {ordinal(c['rank'])}." if c else "- **Biggest climb:** nobody moved up this week.")
    if f.get("fun_facts"):
        lines += ["", "## Fun facts", ""] + [f"- {t}" for t in f["fun_facts"][:3]]
    lines += ["", "## Standings", ""]
    for r in st:
        mv = f", up {r['move']}" if r["move"] > 0 else f", down {-r['move']}" if r["move"] < 0 else ""
        lines.append(f"- **{ordinal(r['rank'])}: {r['name']}**, {r['wins']} wins ({r['this_week']} this week{mv})")
    return "\n".join(lines)


def claude(f, key):
    samples = []
    for p in sorted(glob.glob(os.path.join(ROOT, "recap_style", "*")))[-6:]:
        if p.endswith((".md", ".txt")) and not p.endswith("README.md"):
            samples.append(open(p).read().strip())
    system = ("You write the weekly recap for the Williams family NFL wins pool. Each person drafts three NFL teams "
              "and scores one point per team win. Write in Markdown, 200-400 words, warm and funny family trash talk, "
              "never mean. Use only the facts given; do not invent scores, injuries or news. Cover who is on top, "
              "perfect weeks (3-for-3; say plainly if no one went perfect), anyone shut out, and the biggest climb. "
              "Then add a '## Fun facts' section with the 2-3 most entertaining items from fun_facts, rewritten in your voice.  Open with a short headline "
              "line starting with '# '. End with the full standings as a list.")
    if samples:
        system += "\n\nMatch the voice, structure and length of these past recaps written by the commissioner:\n\n" + \
                  "\n\n---\n\n".join(samples)
    body = json.dumps({"model": MODEL, "max_tokens": 1500, "system": system,
                       "messages": [{"role": "user", "content": "This week's facts as JSON:\n" + json.dumps(f, indent=1)}]}).encode()
    req = urllib.request.Request("https://api.anthropic.com/v1/messages", data=body, headers={
        "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json"})
    with urllib.request.urlopen(req, timeout=120) as r:
        resp = json.load(r)
    return "".join(b.get("text", "") for b in resp["content"]).strip()


def main():
    pool = json.load(open(os.path.join(ROOT, "data", "pool.json")))
    recaps = json.load(open(os.path.join(ROOT, "data", "recaps.json")))
    s = pool["seasons"][-1]
    w = s["completeWeeks"]
    if w == 0 or any(r["year"] == s["year"] and r["week"] == w for r in recaps):
        print("No new complete week to recap.")
        return output(ready="false")
    f = facts(pool, s, w)
    key = os.environ.get("ANTHROPIC_API_KEY")
    text = None
    if key:
        try:
            text = claude(f, key)
        except Exception as e:
            print(f"Claude API call failed, using template instead: {e}")
    text = text or f"# Week {w} recap\n\n" + template(f)
    title = text.splitlines()[0].lstrip("# ").strip() if text.startswith("#") else f"Week {w} recap"
    if text.startswith("#"):
        text = "\n".join(text.splitlines()[1:]).strip()
    with open(os.path.join(ROOT, "recap_draft.md"), "w") as fh:
        fh.write(text)
    output(ready="true", key=f"{s['year']}-{w}", week=str(w), title=title.replace("\n", " "))


if __name__ == "__main__":
    main()
