# DaWiz

Standings page for a 12-team NHL pool. One NHL point = one pool point. Skaters only, no goalies, no other scoring.

Each owner has 16 active players (one per draft round) and 8 bench players (9 after the midseason drop/pick for an owner whose round 3 pick came from the general list). Bench players are shown but never count toward totals.

- Live site: https://dawiz-ui.netlify.app
- Repo: https://github.com/luketorti/dawiz-ui

## What each page shows

- **Standings**: owners ranked by total points, with GP, G, A, TP, PPG (hidden on phones), last night's GP and TP, how many of their players have a game today, and round money (RM, hidden on phones). Tap an owner to open their roster: each active player (in draft-round order) with team, position, round, draft price, a grey game pill when the team plays today (e.g. `7:00 PM vs OTT`, in the viewer's time zone), GP/G/A/TP/PPG and round money, with a Total row. On wide screens the roster becomes a full table with round, position, team and cost in their own columns. Last night's points show as a green `+N` pill. Below the active players is the bench, with "Times Picked: N" (how many owners have that player on their bench) instead of a price.
- **Overnight**: everyone in the NHL who scored a point on the previous day, plus active-roster players who played without scoring, with their pool owner if they are on an active roster. Wide screens add season totals. Bench players are ignored here.
- **Benches**: every player on any owner's bench, best scorers first, with season GP/G/A/TP. Wide screens show a grid with a column per owner and a check mark where that owner picked the player; phones show an owner chip per player. Owner filter at the top. Built in the browser from the standings data, so there is no extra function.
- **Undrafted**: the top 200 scorers who aren't on any owner's active roster, for the midseason drop/pick. Bench spots don't count as drafted, so owners who have a player on their bench show as owner chips, same as the Benches page (a column on wide screens, under the name on phones). Players priced over $2.50 in the bible are dimmed, with a red price and an "Ineligible" pill under the name; a banner at the top says so and a checkbox hides them. Served by `netlify/functions/undrafted.mjs`.
- **Teams** (wide screens only): one owner's full roster table, picked from an alphabetical list of owners (like the Draft filter; the owner's rank shows in the summary line). Clicking an owner on Standings on a wide screen opens it; phones expand the roster in place instead.
- **Draft**: round-by-round recap of the original draft (pick number, player, team, position, price, owner), with each pick's current GP, TP and round money, and a Round or Owner filter. It is a frozen snapshot (see Draft snapshot).
- **The Chase** (in More, under Charts): for each owner, points per game so far and the pace needed for the rest of the season to catch the leader, if the leader keeps their pace.
- **NHL Teams** (click any team logo, or More → NHL Teams): every current skater on one NHL team in one list, best scorers first, with the same columns as Teams but an Owner column instead of Team (a solid chip for an active roster spot, outlined chips for owners who have the player on their bench). Served by `netlify/functions/nhlteam.mjs` plus the standings.
- **Who's Hot** (in More, under Charts): points each owner's team scored over the last 14 days, against what their usual (season) pace would have scored in the same games. Served by `netlify/functions/hot.mjs`.
- **The Money** (in More, under Pool): what each owner has won so far, ranked by total, like the pool's money sheet. Everyone puts in $40; the pots are Half-Way Point ($25 / $15 for 1st / 2nd on the day the league reaches half its games), Regular Season ($100 / $60 / $30 / $10), Round Money and Playoff Money ($60 / $42 / $18, from the separate playoff pool, not built yet). Half-Way and Regular Season show what they would pay if it ended today, in italics, until their date passes. Served by `netlify/functions/money.mjs`.
- **Injury** (in More, under Draft): drafted and bench players on the NHL injury list, with status, injury, estimated return, a short note and their owners. Served by `netlify/functions/injuries.mjs`, from ESPN's injury report (the NHL's API doesn't have one).
- **Drop/Pick** (in More, under Draft): the midseason drop/pick, run live (see Midseason drop/pick below). Everyone follows on a phone or laptop: whose turn it is, the order of each round, every drop and pick with the owner's points before and after, standings, and (after choosing their name) their own team, bench, position counts and the players they can pick in their next round. The organizer enters each choice. Served by `netlify/functions/droppick.mjs`; the rules live in `public/droppick-core.mjs`, which the page and the function both use.
- **Rules** (in More, under Pool): the pool's rules and the playoff pool rules, as on the old site.
- **Admin** (in More, under Pool): how the site is doing and what's next this season, for the organizer (same password as the drop/pick, `DROPPICK_KEY`). The site: storage, the overnight timer, missing days, and whether the NHL and ESPN feeds are answering right now. The season: halfway totals, the drop/pick, publishing the new teams, the end of the season. It only shows things; nothing can be changed there. Served by `netlify/functions/status.mjs`.

Menu: phones show Standings and Overnight as tabs plus a More menu with everything else, in groups that open one at a time; wide screens also show Teams as a tab.

Round money: in each draft round, the active players with at least 1 point are ranked by points and the top four places pay $3.00, $2.26, $1.50 and $0.74. Tied players share the money for the places they cover.

## How it works

- `public/` is the frontend: `index.html` (standings), `overnight.html` (everyone who scored last night, with their pool owner), `team.html` (one owner's roster, wide screens) and `draft.html` (recap of the draft, read from the static `draft.json`), sharing `style.css` and `common.js`. No framework or build step.
- `netlify/functions/standings.mjs` and `overnight.mjs` are Netlify functions (shared helpers in `netlify/lib/nhl.mjs`). On each page load they pull stats, last night's games and today's schedule from the public NHL API and return JSON; `standings` totals each owner's active players, `overnight` lists last night's scorers and who owns them. (The NHL API can't be called straight from a browser, which is why the function exists.)
- Player stats come through a few functions in `netlify/lib/nhl.mjs`: `seasonTotals()`, `dayLines()` (one day's games), `rangeTotals()` (Who's Hot) and `totalsAsOf()` (the halfway pot and the drop/pick snapshot). `SOURCE` at the top of that file picks the NHL service behind them; both give the same numbers:
  - `"stats"` (in use): `api.nhle.com/stats/rest/en/skater/summary`. Quick, but since Dec 17, 2026 it answers `400 Unsupported request (...)` unless a query is written exactly the way nhl.com does it. The rules are listed above `skaterStats()`. At most 100 rows per request, so `skaterStats()` pages through.
  - `"web"` (standby): `api-web.nhle.com`. Adds up all 32 teams' season stats, and reads box scores for one day. To use it if the stats service stops answering: change `SOURCE`, check the numbers locally, publish. To try it locally: `NHL_SOURCE=web node server.mjs`.
  - Both block us for 60 seconds after about 50 quick requests. So results are saved in Netlify Blobs (`netlify/lib/store.mjs`; files in `.netlify/` locally) and shared by every page: totals for 2 minutes (or until 10 AM ET if fetched since 4 AM, when no games are played), a finished day for good. If the NHL isn't answering, a copy up to 30 minutes old is used as is; Standings uses one up to a day old and says so at the top of the page.
- `netlify/functions/morning.mjs` runs by itself every 20 minutes from 4:00 to 5:40 AM ET (an hour later in summer) and saves last night's scoring, the season totals as of last night, and any of the last 14 days still missing. Netlify only runs it on the published site. Its log line says what it saved, and so does the Admin page.
- `data/` holds the two spreadsheets you edit by hand. `data/teamFeed.csv` is the source of truth for who owns whom. `data/bibleFeed.csv` lists every player with their draft price and position, and is the source of truth for both. A drafted player listed at $0.00 is a "freebie" priced by draft position: (owners × 16 + 1 − pick) / 100.
- `scripts/build-bible.mjs` turns the bible into `netlify/lib/bible.json`; `scripts/build-rosters.mjs` turns `data/teamFeed.csv` into `netlify/functions/rosters.json`, using bible positions.
- `server.mjs` is a local stand-in for Netlify, for testing only.
- The drop/pick stores its event in Netlify Blobs (two values: the starting snapshot and the list of choices), with strong consistency so every phone sees a choice at once.

## When the feeds change

The two files in `data/` only change in two situations. Everything else (stats, schedule, last night's scorers) comes from the NHL automatically.

### 1. Midseason drop/pick (some owners' teams change)

The event runs on the Drop/Pick page (rule 8 on the Rules page). All numbers are season totals frozen at the halfway date (`HALFWAY` in `netlify/functions/money.mjs`: 672 of 1,344 games, Jan 3, 2027).

**How it works**
- Round 1 goes from the lowest owner up by the halfway standings (rule 9). Rounds 2 and 3 are re-sorted the same way by the totals after the previous round. Passing round 1 means sitting out round 2.
- Rounds 1 and 2: the pick comes off the owner's own bench. Round 3: any bench player, or anyone not on an active roster priced at $2.50 or less.
- Nobody can pick a player on an active roster or a player who was dropped (the Phil Ross Rule). Every team keeps at least 2 each of C, L, R and D.
- A new player brings all his season points and takes the dropped player's round slot (and that round's money). A pick off the owner's own bench swaps places with the dropped player; otherwise the dropped player goes into a 9th bench spot (B9). So every player who was ever on a team stays listed, which the playoff pool needs.

**Before the event**
1. In Netlify (Site configuration → Environment variables) set `DROPPICK_KEY` to the organizer's password. Without it nobody can enter choices.
2. Rehearse on the test site (https://dawizuidev.netlify.app, which has its own `DROPPICK_KEY` and its own storage): start an event, enter choices to the end, then try the finish script on a copy of the files with `node scripts/finish-droppick.mjs --test`. Delete the event afterwards ("Delete the event…").
3. Publish the live site with the Drop/Pick page (one deploy; a new `DROPPICK_KEY` only counts in deploys made after it's set). Make sure no test event is left on it.

**On the night**
1. Open Drop/Pick, click "Organizer" at the bottom and enter the password. Start the drop/pick (stats as of the halfway date).
2. Enter each choice as it's announced; the lists hold only legal drops and picks (type part of a name to find a pick), and moves that break the position rule are refused. "Undo last entry" fixes a mistake. Everyone else's page checks for new choices every 20 seconds while it's on screen (the one exception to the no-auto-refresh rule; it stops when the event ends).
3. When the last choice is in, every screen says the drop/pick is over. Everything is already saved on the site. Don't delete the event yet.

**Afterwards** (one deploy)
1. In the project folder, with the latest version from GitHub, run the finish script:
   ```bash
   node scripts/finish-droppick.mjs
   ```
   It reads the finished event from the live site and lists every choice so you can check them. It saves the record (`public/droppick.json`), writes the new teams (`data/teamFeed.csv`), freezes the Half-Way Point winners (`HALFWAY_PAID` in `netlify/functions/money.mjs`, otherwise computed with the new teams) and rebuilds the rosters. It stops without changing anything if the event isn't finished, looks like a rehearsal, or started from different teams. The draft isn't touched: it stays a record of the original draft, so don't rebuild it.
2. Check the site locally with `node server.mjs`, then commit, push and publish (see Deploy).
3. Once the new teams are on the live site, you can delete the event on the Drop/Pick page. The page then shows the saved record.

The organizer panel's two "Backup" buttons download the same `teamFeed.csv` and `droppick.json`, in case the script can't be used. Then also set `HALFWAY_PAID` by hand, from The Money as it stood before the new teams, and run `node scripts/build-rosters.mjs`.

### 2. New year (new bible, new draft, new teams)

1. Replace `data/bibleFeed.csv` and `data/teamFeed.csv` with the new versions.
2. Rebuild everything. The draft step needs `--force` because it normally refuses to overwrite the old draft, and a new season is the one time you want that:
   ```bash
   node scripts/build-bible.mjs
   node scripts/build-rosters.mjs
   node scripts/build-draft.mjs --force
   ```
3. Change the edition in the Standings heading: in `public/index.html`, `DaWiz L` becomes `DaWiz LI` (it's the only place the numeral appears).
4. Clear last season's drop/pick: delete `public/droppick.json`, set `HALFWAY_PAID` back to `null` and set `HALFWAY` to the new season's halfway date (both in `netlify/functions/money.mjs`), and delete any event left on the Drop/Pick page.
5. Check it locally with `node server.mjs`. Early in a season, standings show zeros and Overnight is empty until games are played. Make sure the owners, the draft order, positions and prices look right.
6. Commit, push and publish (see Deploy).

The season is worked out from today's date (it switches on September 1), and the snake order and freebie pricing follow the number of owners and rounds in `teamFeed.csv`, so nothing else there needs editing.

`rosters.json`, `bible.json` and `draft.json` must be committed, since Netlify doesn't run the build scripts.

### Feed layouts

`teamFeed.csv`:
- Row 2: owner names, one per column, in round-1 pick order.
- Rows labelled `1`–`16`: the active player in that draft round for each owner.
- Rows labelled `B1`–`B8`: bench players, in display order. After the drop/pick there may be a `B9` row (round 3 drops), blank for owners who didn't use it.
- IDs are NHL player IDs without the leading `84` (sheet `78402` = API `8478402`).

`bibleFeed.csv`: header `NHL ID,Full Name,Cost,Pos`, one row per player, IDs without the leading `84`.

Player names come from the NHL API (the build script looks them up). Positions and prices come from the bible.

## Draft snapshot

`public/draft.json` is generated with `node scripts/build-draft.mjs` and is deliberately not rebuilt when rosters change (such as after the drop/pick), so the draft page stays a true record of the draft. The script refuses to overwrite it unless run with `--force`, which you only use at the start of a new season.

## Run locally

Requires Node 22 or newer (the functions import JSON files with `with { type: "json" }`). No install step: `package.json` only lists `@netlify/blobs`, the drop/pick's storage on Netlify, which Netlify installs itself. Locally the drop/pick keeps its state in `.netlify/droppick-*.json` instead, and the organizer password is `local`.

```bash
node server.mjs
```

Then open http://localhost:8888. Restart the server after changing the function or `rosters.json`; changes to `index.html` just need a refresh.

## Deploy

Hosted on Netlify's free tier. `netlify.toml` sets `public/` as the site and `netlify/functions/` as the functions folder, so importing the repo into Netlify needs no extra settings.

Auto-publish is turned off. Pushing to GitHub does not change the live site; publish from the site's Deploys tab in Netlify when you're ready. Production deploys cost 15 of the 300 free monthly credits, so release in batches rather than per change.

## Known behavior

- **Standings are live.** Season totals come straight from the NHL stats, so a point appears shortly after a game ends, including games finished earlier today. "Last Night" is only the previous day's games (Eastern time), so TP minus Last Night is not strictly "yesterday's standings" until the day rolls over. This was considered and deliberately left as is.
- **The NHL's services change without notice.** On Nov 20, 2026 the stats service stopped honouring `limit=-1` and quietly returned the first 100 rows, so Standings collapsed without an error; on Dec 17 it began refusing queries not written nhl.com's way. If the pages stop loading, look at the function's log for the NHL's answer first: the word in brackets says which rule was broken. `skaterStats()` checks that it got every row.
- **No auto-refresh.** Each page fetches its data once when opened; reload to update. The one exception is the Drop/Pick page while an event is live (a small check every 20 seconds, only while the page is on screen, about 2 credits for a 2-hour event). A tab left open from before a deploy keeps running the old code until reloaded.
- **"Playing Tonight" / game pills** use the NHL schedule for today (Eastern date) and count every game today, played or not. Postponed games are ignored.
- **Netlify badge.** Netlify adds its own "Powered by Netlify" badge and script to every page; it is not in this repo and can't be removed from the code.
- **No automated tests.** To sanity-check after changes: run it locally, and confirm the points of owned players on Overnight add up to the Standings "Last Night" TP column.

## Data sources

- Stats and schedule: `api.nhle.com` and `api-web.nhle.com` (public, no key)
- Player photos and team logos: `assets.nhle.com`
- Player links: `nhl.com/player/{id}`
- Page-view counts: GoatCounter (`gerryssites.goatcounter.com`, no cookies). `common.js` loads its script on the live site (`dawiz-ui.netlify.app`) only, so local testing and other copies of the site don't count; update that check if the site moves to another domain.
