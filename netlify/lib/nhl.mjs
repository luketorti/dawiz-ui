// Shared NHL API helpers for the Netlify functions. Pages ask for seasonTotals() or dayLines() and don't know
// which NHL service the numbers come from.
import { claim, load, release, save } from "./store.mjs";

// Where player stats come from:
//   "web"    api-web.nhle.com: every team's season stats added up, and box scores for one day. Saved and shared
//            between the pages (see shared), because that service blocks us for 60 s after 50 requests in ~10 s.
//   "stats"  api.nhle.com/stats: one fast query. Since Dec 17, 2026 it refuses them ("Unsupported request").
// If the stats service comes back: change this to "stats", run the site locally, check the numbers, publish.
export const SOURCE = "web";

export const STATS = "https://api.nhle.com/stats/rest/en/skater/summary";
export const WEB = "https://api-web.nhle.com/v1";

// Dates in NHL "hockey time" (Eastern).
export const etDate = (offsetDays = 0) => {
  const d = new Date(Date.now() + offsetDays * 864e5);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(d);
};

// NHL season ID for an ET date ("2026-10-16" -> "20262027"); seasons switch on September 1.
export const seasonId = (date = etDate()) => {
  const [y, m] = date.split("-").map(Number);
  const start = m >= 9 ? y : y - 1;
  return `${start}${start + 1}`;
};

// Stay under api-web's limit: at most 45 requests in any 11 seconds (per running function); the rest wait their turn.
const recent = [];
async function webTurn() {
  for (;;) {
    const now = Date.now();
    while (recent.length && now - recent[0] > 11000) recent.shift();
    if (recent.length < 45) return void recent.push(now);
    await new Promise((done) => setTimeout(done, recent[0] + 11001 - now));
  }
}

// Retries a few times on 429 (rate limit), unless the service says to stay away for longer than a visitor would wait.
export const getJson = async (url) => {
  for (let attempt = 1; ; attempt++) {
    if (url.startsWith(WEB)) await webTurn();
    const r = await fetch(url);
    if (r.ok) return r.json();
    if (r.status !== 429 || attempt === 4 || Number(r.headers.get("retry-after")) > 5) {
      throw Object.assign(new Error(`${r.status} ${url}`), { status: r.status });
    }
    await new Promise((done) => setTimeout(done, 400 * attempt));
  }
};

// Every row of a skater stats query. The stats API returns at most 100 rows per request (it used to honour
// limit=-1 but quietly stopped in Nov 2026), so page through with `start`, sorted by player id so pages don't
// overlap. One request at a time: the API rate-limits bursts. `query` is the rest of the URL, e.g.
// `cayenneExp=...` or `isAggregate=true&cayenneExp=...`. Returns { data, total } like a single call did.
const PAGE = 100;
const BY_ID = encodeURIComponent(JSON.stringify([{ property: "playerId", direction: "ASC" }]));
export const skaterStats = async (query) => {
  const data = [];
  for (let start = 0; ; start += PAGE) {
    const page = await getJson(`${STATS}?limit=${PAGE}&start=${start}&sort=${BY_ID}&${query}`);
    data.push(...page.data);
    if (page.data.length < PAGE || data.length >= page.total) return { data, total: page.total };
  }
};

// Narrows a stats query to these players: " and playerId in (...)". Asking only for the players a page needs is
// much faster than paging through the whole league (the pool's ~250 players are 3 pages instead of 8).
export const onlyIds = (ids) => ` and playerId in (${[...new Set(ids)].join(",") || 0})`;

// ---- What the pages use ----

// Season totals (regular season), one row per skater: { playerId, skaterFullName, positionCode, teamAbbrevs (current
// team last), gamesPlayed, goals, assists, points }. `ids` narrows it to those players. `maxAge` (seconds) is how old
// a saved copy may be ("web" only).
export async function seasonTotals({ ids, season = seasonId(), maxAge = 120 } = {}) {
  if (SOURCE === "stats") {
    return (await skaterStats(`cayenneExp=${encodeURIComponent(`seasonId=${season} and gameTypeId=2${ids ? onlyIds(ids) : ""}`)}`)).data;
  }
  const { rows } = await shared(`totals-${season}`, (c) => age(c) < maxAge, (old) => webTotals(season, old));
  return only(rows, ids);
}

// Every skater who played on one date (regular season), one row each: { playerId, skaterFullName, positionCode,
// teamAbbrev, opponentTeamAbbrev, homeRoad, gamesPlayed, goals, assists, points }. From "web" the name is short
// ("J. Miller"); use the one in seasonTotals.
export async function dayLines(date, ids) {
  if (SOURCE === "stats") {
    const exp = `gameDate>="${date}" and gameDate<="${date}" and gameTypeId=2${ids ? onlyIds(ids) : ""}`;
    return (await skaterStats(`isGame=true&cayenneExp=${encodeURIComponent(exp)}`)).data;
  }
  // Once every game is official the day is kept for good.
  const { rows } = await shared(`day-${date}`, (c) => c.data.final || age(c) < 120, () => webDay(date));
  return only(rows, ids);
}

// ---- The "web" source ----

const only = (rows, ids) => {
  if (!ids) return rows;
  const want = new Set(ids);
  return rows.filter((r) => want.has(r.playerId));
};
const age = (copy) => (Date.now() - copy.at) / 1000;
const MAX_STALE = 30 * 60; // if a refresh fails, a saved copy up to this old (seconds) is better than an error page

// One saved copy of `build()` for all pages. Uses the copy while `fresh(copy)`; otherwise one function refreshes it and
// the others use the old copy or wait for the new one.
const running = new Map(); // key -> refresh under way in this process
async function shared(key, fresh, build) {
  const copy = await load(key); // checked per caller, since each accepts a different age
  if (copy && fresh(copy)) return copy.data;
  if (!running.has(key)) running.set(key, refresh(key, fresh, build).finally(() => running.delete(key)));
  return running.get(key);
}
async function refresh(key, fresh, build) {
  let copy = await load(key);
  if (copy && fresh(copy)) return copy.data;
  const usable = () => copy && age(copy) < MAX_STALE;
  if (!(await claim(key, 40000))) {
    for (let i = 0; i < 25 && !usable(); i++) {
      await new Promise((done) => setTimeout(done, 800));
      copy = await load(key);
    }
    if (usable() || (copy && fresh(copy))) return copy.data;
    throw new Error(`no saved copy of ${key}, and its refresh hasn't worked`);
  }
  copy = await load(key); // someone may have finished just before the claim
  if (copy && fresh(copy)) return release(key).then(() => copy.data);
  try {
    const data = await build(copy?.data);
    await save(key, { at: Date.now(), data });
    await release(key);
    return data;
  } catch (e) {
    await release(key, 60000);
    console.warn(`refreshing ${key} failed: ${e.message}`);
    if (usable()) return copy.data;
    throw e;
  }
}

// Runs fn over the list, 4 at a time, keeping the order.
async function each(list, fn) {
  const out = [];
  let next = 0;
  await Promise.all([1, 2, 3, 4].map(async () => {
    while (next < list.length) {
      const i = next++;
      out[i] = await fn(list[i]);
    }
  }));
  return out;
}

// A missing team would quietly drop its players' points, so any team failing fails the whole refresh.
const TEAMS = ["ANA", "BOS", "BUF", "CAR", "CBJ", "CGY", "CHI", "COL", "DAL", "DET", "EDM", "FLA", "LAK", "MIN", "MTL", "NJD",
  "NSH", "NYI", "NYR", "OTT", "PHI", "PIT", "SEA", "SJS", "STL", "TBL", "TOR", "UTA", "VAN", "VGK", "WPG", "WSH"];

async function webTotals(season, old) {
  const clubs = await each(TEAMS, (team) =>
    getJson(`${WEB}/club-stats/${team}/${season}/2`).catch((e) => {
      if (e.status === 404) return null;
      throw e;
    })
  );
  // No team has a page before a new season's first games. At any other time that means something is wrong.
  const missing = TEAMS.filter((_, i) => !clubs[i]);
  if (missing.length === TEAMS.length && ["09", "10"].includes(etDate().slice(5, 7))) return { rows: [], traded: {} };
  if (missing.length) throw new Error(`no season stats for ${missing.join(", ")}`);

  const byId = new Map();
  clubs.forEach((club, i) => {
    for (const s of club.skaters) {
      if (!byId.has(s.playerId)) {
        byId.set(s.playerId, { playerId: s.playerId, skaterFullName: `${s.firstName.default} ${s.lastName.default}`, positionCode: s.positionCode, gamesPlayed: 0, goals: 0, assists: 0, points: 0, gp: {} });
      }
      const r = byId.get(s.playerId);
      for (const k of ["gamesPlayed", "goals", "assists", "points"]) r[k] += s[k];
      r.gp[TEAMS[i]] = s.gamesPlayed;
    }
  });

  // A traded player is listed by each team he played for, which doesn't say where he is now. Look that up once, then
  // remember it: after that, the team his games played goes up with is the current one.
  const traded = {};
  const rows = [...byId.values()];
  await each(rows.filter((r) => Object.keys(r.gp).length > 1), async (r) => {
    const was = old?.traded?.[r.playerId];
    const teams = Object.keys(r.gp);
    let team;
    if (was && teams.length === Object.keys(was.gp).length) team = teams.find((t) => r.gp[t] > (was.gp[t] ?? 0)) ?? was.team;
    else team = (await getJson(`${WEB}/player/${r.playerId}/landing`).catch(() => null))?.currentTeamAbbrev;
    if (team) traded[r.playerId] = { gp: r.gp, team };
  });
  for (const r of rows) {
    const teams = Object.keys(r.gp);
    const now = traded[r.playerId]?.team;
    r.teamAbbrevs = (now ? [...teams.filter((t) => t !== now), now] : teams).join(",");
    delete r.gp;
  }
  return { rows, traded };
}

// Finished games only, so a game still being played after midnight shows up once it ends.
async function webDay(date) {
  const games = (await getJson(`${WEB}/score/${date}`)).games.filter(
    (g) => g.gameType === 2 && g.gameDate === date && (!g.gameScheduleState || g.gameScheduleState === "OK")
  );
  const done = games.filter((g) => ["FINAL", "OFF"].includes(g.gameState));
  const rows = (await each(done, async (g) => {
    const box = (await getJson(`${WEB}/gamecenter/${g.id}/boxscore`)).playerByGameStats;
    return [["awayTeam", "homeTeam", "R"], ["homeTeam", "awayTeam", "H"]].flatMap(([us, them, homeRoad]) =>
      [...box[us].forwards, ...box[us].defense].map((p) => ({
        playerId: p.playerId, skaterFullName: p.name.default, positionCode: p.position, teamAbbrev: g[us].abbrev,
        opponentTeamAbbrev: g[them].abbrev, homeRoad, gamesPlayed: 1, goals: p.goals, assists: p.assists, points: p.points,
      }))
    );
  })).flat();
  return { rows, final: date < etDate() && games.every((g) => g.gameState === "OFF") };
}
