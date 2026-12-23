"""Daily job: pull NFL regular-season results from ESPN into data/pool.json.

- Updates the latest season's team results week by week (W / L / T).
- Marks a week complete once every game that week is final (or postponed/canceled).
- Starts a new season when data/draft_<year>.csv exists and ESPN has moved to that year.
Uses only the Python standard library.
"""
import csv, datetime, json, os, re, sys, time, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
POOL = os.path.join(ROOT, "data", "pool.json")
API = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?seasontype=2&week={week}&dates={year}"
POST_API = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?seasontype=3&week={week}&dates={year}"
POST_ROUNDS = {1: 1, 2: 2, 3: 3, 5: 4}  # ESPN postseason week -> round (week 4 is the Pro Bowl)
DONE_STATES = {"STATUS_FINAL", "STATUS_FINAL_OVERTIME", "STATUS_POSTPONED", "STATUS_CANCELED"}
# ESPN team nickname -> name used in the pool, if they ever differ
ALIASES = {"Football Team": "Commanders", "Redskins": "Commanders"}


def get(url, tries=3):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "family-wins-pool/1.0"})
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.load(r)
        except Exception as e:  # network hiccup: retry, then fail loudly
            if i == tries - 1:
                raise RuntimeError(f"ESPN request failed: {url}: {e}")
            time.sleep(5 * (i + 1))


def week_results(year, week):
    """Return (results {team: W/L/T}, games_total, games_done)."""
    data = get(API.format(year=year, week=week))
    out, total, done = {}, 0, 0
    for ev in data.get("events", []):
        comp = ev["competitions"][0]
        st = comp["status"]["type"]
        total += 1
        finished = st.get("completed") or st.get("name") in DONE_STATES
        if finished:
            done += 1
        if not st.get("completed"):
            continue
        teams = comp["competitors"]
        tie = not any(t.get("winner") for t in teams)
        for t in teams:
            name = ALIASES.get(t["team"]["name"], t["team"]["name"])
            out[name] = "T" if tie else ("W" if t.get("winner") else "L")
    return out, total, done


# Playoff status comes from nflplayoffscenarios.com (codes after each team in its standings tables:
# x = clinched playoff berth, y = clinched division, e = eliminated, k = out of the division race only).
# If that site can't be read, ESPN's standings "clincher" flag is used instead.
SCENARIOS = "https://nflplayoffscenarios.com/"
STANDINGS = "https://site.api.espn.com/apis/v2/sports/football/nfl/standings?season={year}"
ABBR = {"ARI": "Cardinals", "ATL": "Falcons", "BAL": "Ravens", "BUF": "Bills", "CAR": "Panthers", "CHI": "Bears",
        "CIN": "Bengals", "CLE": "Browns", "DAL": "Cowboys", "DEN": "Broncos", "DET": "Lions", "GB": "Packers",
        "HOU": "Texans", "IND": "Colts", "JAX": "Jaguars", "JAC": "Jaguars", "KC": "Chiefs", "LV": "Raiders",
        "LAC": "Chargers", "LAR": "Rams", "MIA": "Dolphins", "MIN": "Vikings", "NE": "Patriots", "NO": "Saints",
        "NYG": "Giants", "NYJ": "Jets", "PHI": "Eagles", "PIT": "Steelers", "SF": "49ers", "SEA": "Seahawks",
        "TB": "Buccaneers", "TEN": "Titans", "WAS": "Commanders", "WSH": "Commanders"}


def get_text(url):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (family-wins-pool)"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read().decode("utf-8", "replace")


def parse_scenarios(html, year):
    """{team: "in" | "out"} for teams with a clinch/elimination code. Raises if the page doesn't look right."""
    text = re.sub(r"<(em|i)\b[^>]*>", "\u2039", html, flags=re.I)
    text = re.sub(r"</(em|i)>", "\u203a", text, flags=re.I)
    text = re.sub(r"<[^>]+>", " ", text)
    text = text.replace("&nbsp;", " ")
    if "eliminated from playoff contention" not in text or str(year) not in text:
        raise ValueError(f"page doesn't look like the {year} playoff picture")
    seen = {a for a in ABBR if re.search(rf"\b{a}\b", text)}
    if len({ABBR[a] for a in seen}) < 30:
        raise ValueError(f"only found {len(seen)} team abbreviations")
    out = {}
    for abbr, codes in re.findall(r"\b([A-Z]{2,3})\s*\u2039\s*([a-z*]{1,4})\s*\u203a", text):
        if abbr not in ABBR:
            continue
        team = ABBR[abbr]
        if "e" in codes:
            out[team] = "out"
        elif any(c in codes for c in "xyz*") and out.get(team) != "out":
            out[team] = "in"
    return out


def espn_status(year):
    data = get(STANDINGS.format(year=year))
    out = {}
    for conf in data.get("children", []):
        for e in conf.get("standings", {}).get("entries", []):
            name = ALIASES.get(e["team"]["name"], e["team"]["name"])
            flag = next((st.get("displayValue") for st in e.get("stats", []) if st.get("name") == "clincher"), None)
            flag = (flag or "").strip().lower()
            if flag:
                out[name] = "out" if flag == "e" else "in"
    return out


def scenario_pages(year, home):
    """Homepage first, then the newest weekly 'playoff picture' and 'live picture' pages it links to."""
    links = re.findall(rf"https?://nflplayoffscenarios\.com/{year}/week/(\d+)/week-\d+-(playoff-picture|live-picture|standings)/", home)
    rank = {"live-picture": 2, "playoff-picture": 1, "standings": 0}
    best = sorted(set(links), key=lambda x: (int(x[0]), rank[x[1]]), reverse=True)[:3]
    return [f"{SCENARIOS}{year}/week/{w}/week-{w}-{kind}/" for w, kind in best]


def playoff_status(year):
    errors = []
    try:
        home = get_text(SCENARIOS)
        for url, html in [(SCENARIOS, home)] + [(u, None) for u in scenario_pages(year, home)]:
            try:
                res = parse_scenarios(html if html is not None else get_text(url), year)
                print(f"Playoff status from {url}")
                return res
            except Exception as e:
                errors.append(f"{url}: {e}")
    except Exception as e:
        errors.append(str(e))
    print("nflplayoffscenarios.com unreadable (" + "; ".join(errors) + "); using ESPN standings instead.")
    return espn_status(year)


def update_postseason(s):
    """Record finished playoff games (used for the first-place tiebreaker from 2025-26 on)."""
    ps = s.setdefault("postseason", {"games": [], "complete": False})
    if ps.get("complete"):
        return
    games = []
    for week, rnd in POST_ROUNDS.items():
        data = get(POST_API.format(year=s["year"], week=week))
        for ev in data.get("events", []):
            comp = ev["competitions"][0]
            if not comp["status"]["type"].get("completed"):
                continue
            teams = {ALIASES.get(c["team"]["name"], c["team"]["name"]): int(float(c.get("score") or 0)) for c in comp["competitors"]}
            win = next((ALIASES.get(c["team"]["name"], c["team"]["name"]) for c in comp["competitors"] if c.get("winner")), None)
            games.append({"round": rnd, "teams": teams, "winner": win})
    ps["games"] = games
    ps["complete"] = any(g["round"] == 4 for g in games)
    print(f"Postseason: {len(games)} games final{' (Super Bowl done)' if ps['complete'] else ''}.")


PFR_ODDS = "https://www.pro-football-reference.com/years/{year}/preseason_odds.htm"


def preseason_odds(year):
    """{team: win total} from Pro Football Reference's preseason odds page (the 'W/L O-U' column)."""
    html = get_text(PFR_ODDS.format(year=year)).replace("<!--", "").replace("-->", "")
    out = {}
    for row in re.findall(r"<tr[^>]*>(.*?)</tr>", html, flags=re.S):
        cells = re.findall(r"<t[hd][^>]*data-stat=\"([^\"]+)\"[^>]*>(.*?)</t[hd]>", row, flags=re.S)
        cells = {k: re.sub(r"<[^>]+>", "", v).strip() for k, v in cells}
        name = next((v for v in cells.values() if re.match(r"^[A-Z][a-z.]+( [A-Z0-9][a-z0-9]+)+$", v)), None)
        ou = next((v for k, v in cells.items() if "ou" in k.lower() or "win_total" in k.lower()), None)
        if name and ou and re.match(r"^\d{1,2}(\.\d)?$", ou):
            nick = "Commanders" if name.startswith("Washington") else name.split()[-1]
            out[ALIASES.get(nick, nick)] = float(ou)
    if len(out) < 30:
        raise ValueError(f"only parsed {len(out)} teams")
    return out


def fill_odds(s):
    """Fill missing preseason win totals for the season (once; retried daily until it works)."""
    if all(t.get("exp") is not None for t in s["teams"].values()):
        return
    try:
        odds = preseason_odds(s["year"])
        for team, v in odds.items():
            if team in s["teams"]:
                s["teams"][team]["exp"] = v
        s["oddsSource"] = PFR_ODDS.format(year=s["year"])
        print(f"Preseason win totals from Pro Football Reference: {len(odds)} teams.")
    except Exception as e:
        print(f"Couldn't read Pro Football Reference preseason odds yet: {e}")


def label(year):
    return f"{year}-{(year + 1) % 100:02d}"


def maybe_start_season(pool):
    last = pool["seasons"][-1]
    nxt = last["year"] + 1
    path = os.path.join(ROOT, "data", f"draft_{nxt}.csv")
    if not os.path.exists(path):
        return False
    probe, total, _ = week_results(nxt, 1)
    if total == 0:
        print(f"Draft file for {nxt} found, but ESPN has no {nxt} week 1 schedule yet.")
        return False
    with open(path, newline="") as f:
        picks = [{"pick": int(r["pick"]), "member": r["member"].strip(), "team": r["team"].strip()} for r in csv.DictReader(f)]
    # every NFL team, taken from the week 1 schedule plus anything drafted
    sched = get(API.format(year=nxt, week=1))
    names = {ALIASES.get(c["team"]["name"], c["team"]["name"]) for ev in sched["events"] for c in ev["competitions"][0]["competitors"]}
    bad = [p["team"] for p in picks if p["team"] not in names and len(names) >= 28]
    if bad:
        sys.exit(f"draft_{nxt}.csv has team names ESPN doesn't use: {bad}. Use nicknames like 'Packers'.")
    names |= {p["team"] for p in picks}
    members = []
    for p in sorted(picks, key=lambda p: p["pick"]):
        if p["member"] not in members:
            members.append(p["member"])
    pool["seasons"].append({"season": label(nxt), "year": nxt, "weeks": 18, "completeWeeks": 0,
                            "members": members, "picks": sorted(picks, key=lambda p: p["pick"]),
                            "teams": {n: {"exp": None, "results": [None] * 18, "playoff": None} for n in sorted(names)}})
    print(f"Started season {label(nxt)} with {len(members)} members.")
    return True


def main():
    with open(POOL) as f:
        pool = json.load(f)
    before = json.dumps(pool["seasons"], sort_keys=True)
    maybe_start_season(pool)
    s = pool["seasons"][-1]
    fill_odds(s)
    if s["completeWeeks"] >= s["weeks"]:
        if s.get("postseason", {}).get("complete"):
            print(f"{s['season']} and its playoffs are complete; nothing to update.")
        else:
            update_postseason(s)
    else:
        complete = 0
        for week in range(1, s["weeks"] + 1):
            res, total, done = week_results(s["year"], week)
            if total == 0:
                break
            for team, r in res.items():
                if team not in s["teams"]:
                    sys.exit(f"ESPN team '{team}' isn't in the pool data. Add it to ALIASES in update_scores.py.")
                s["teams"][team]["results"][week - 1] = r
            if done == total and complete == week - 1:
                complete = week
            if done == 0:  # nothing played yet this week; later weeks haven't started either
                break
        if complete or not s["completeWeeks"]:  # an empty ESPN reply shouldn't wipe progress
            s["completeWeeks"] = complete
        print(f"{s['season']}: complete through week {complete}.")
        try:  # playoff clinch/elimination flags; a failure here shouldn't stop the score update
            flags = playoff_status(s["year"])
            for team, f in flags.items():
                # once a team is in or out it stays that way, so a bad read can't undo it
                if team in s["teams"] and not s["teams"][team].get("playoff"):
                    s["teams"][team]["playoff"] = f
            print(f"Playoff flags: {sum(f == 'in' for f in flags.values())} clinched, {sum(f == 'out' for f in flags.values())} eliminated.")
        except Exception as e:
            print(f"Couldn't read playoff flags: {e}")
    if json.dumps(pool["seasons"], sort_keys=True) != before:
        pool["updated"] = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")
        with open(POOL, "w") as f:
            json.dump(pool, f, indent=1)
        print("pool.json updated.")
    else:
        print("No changes.")


if __name__ == "__main__":
    main()
