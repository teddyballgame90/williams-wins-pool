# Williams Family Wins Pool

The pool's website. It updates itself every morning from ESPN and drafts a recap every Tuesday.

## How it works

| Piece | What it does |
|---|---|
| `index.html`, `assets/` | The website. All standings, charts and history are computed in the browser from the data files. |
| `data/pool.json` | Every season since 2019-20: draft picks and each NFL team's W/L/T by week. |
| `data/recaps.json` | Published weekly recaps. |
| `scripts/update_scores.py` | Pulls results from ESPN's public scoreboard into `pool.json`, playoff clinched/eliminated status from nflplayoffscenarios.com (ESPN standings as a backup), and each new season's preseason win totals from Pro Football Reference (pro-football-reference.com/years/YEAR/preseason_odds.htm). |
| `scripts/recap.py` | Builds the week's facts and writes the recap draft (with Claude if an API key is set, otherwise a plain template). |
| `.github/workflows/daily.yml` | Runs the score update every morning (~5:15am Central) and republishes the site. |
| `.github/workflows/recap.yml` | Tuesday ~7:20am Central (retries Wednesday): updates scores, drafts the recap and opens it as a GitHub issue, which GitHub emails to you. |
| `.github/workflows/publish.yml` | When you add the **publish** label to a recap issue, posts it to the site. |

## One-time setup (about 15 minutes)

1. **Create a GitHub account** at github.com/signup.
2. **Create a repository**: click **+ → New repository**, name it `wins-pool`, choose **Public** (free hosting needs a public repo), and click **Create repository**.
3. **Upload the files**: on the new repo page click **uploading an existing file**, then drag in everything inside this folder, including the `.github` folder. On a Mac, press **Cmd+Shift+.** in Finder first so the hidden `.github` folder shows. Click **Commit changes**.
4. **Turn on the website**: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
5. **Let the jobs save data**: **Settings → Actions → General → Workflow permissions → Read and write permissions → Save**.
6. **Optional: recaps written by Claude.** Create an API key at console.anthropic.com (add a few dollars of credit; each recap costs a few cents). Then **Settings → Secrets and variables → Actions → New repository secret**, name `ANTHROPIC_API_KEY`, paste the key. Without it, recaps use a plain template.
7. **First run**: **Actions** tab → **Daily score update** → **Run workflow**. When it finishes, your site is live at `https://YOUR-USERNAME.github.io/wins-pool/`.

## Every week

- Nothing to do until Tuesday morning, when you get an email titled **Recap draft: …**
- Open it on GitHub, click **…→ Edit** on the issue to tweak the title or text, then add the label **publish** (right-hand side, **Labels**). The recap goes live in about a minute.
- To skip a week, close the issue.
- To run things off-schedule: **Actions** tab → pick the workflow → **Run workflow**.

## Recap voice

Put a few of your past summary emails in `recap_style/` as `.md` or `.txt` files (one email per file). Claude copies their voice and structure.

## Each August (new season)

1. Copy `data/draft_template.csv` to `data/draft_2027.csv` (use the new season's year) and fill in the 30 picks: overall pick number, person, team nickname as ESPN writes it (`Packers`, `49ers`, `Commanders`).
2. If GitHub paused the scheduled jobs over the off-season (it does after 60 days with no activity, and emails you), re-enable them under the **Actions** tab.
3. Once ESPN posts the week 1 schedule, the daily job starts the new season on its own.

## Fixing a result by hand

Edit `data/pool.json` on GitHub (pencil icon). Note that the daily job re-reads the current season from ESPN, so a hand edit to this season is overwritten if ESPN disagrees.
