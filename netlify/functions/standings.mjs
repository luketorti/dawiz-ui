import rosters from "./rosters.json" with { type: "json" };
import { WEB, dayLines, etDate, getJson, seasonId, seasonTotalsOrBackup, teamGamesPlayed, weekGames } from "../lib/nhl.mjs";

export const SEASON_GAMES = 84; // 84-game seasons from 2026-27 (1344 league games)
const teamCache = new Map(); // playerId -> current team, for players with no games yet

async function currentTeam(id) {
  if (!teamCache.has(id)) {
    try {
      teamCache.set(id, (await getJson(`${WEB}/player/${id}/landing`)).currentTeamAbbrev ?? null);
    } catch {
      return null;
    }
  }
  return teamCache.get(id);
}

// Every pool player (active and bench): the only players whose stats this page needs.
const poolIds = rosters.flatMap((r) => [...r.players, ...(r.bench ?? [])].map((p) => p.id));

// How many benches each player is on (the same player can sit on several owners' benches).
const benchCounts = new Map();
for (const r of rosters) for (const p of r.bench ?? []) benchCounts.set(p.id, (benchCounts.get(p.id) ?? 0) + 1);

// Pays places 1..n of a ranked list (best first). Tied entries share the pool of the places they cover, rounded to
// the cent (e.g. two tied for 2nd each get (2.26 + 1.50) / 2 = 1.88). Adds into `paid` (key -> amount).
export const cents = (x) => Math.round(x * 100) / 100;
export function payPlaces(ranked, pay, score, key, paid = new Map()) {
  for (let i = 0, place = 0; i < ranked.length && place < pay.length; ) {
    let j = i;
    while (j < ranked.length && score(ranked[j]) === score(ranked[i])) j++;
    const each = cents(pay.slice(place, place + j - i).reduce((n, v) => n + v, 0) / (j - i));
    for (let k = i; k < j; k++) paid.set(key(ranked[k]), cents((paid.get(key(ranked[k])) ?? 0) + each));
    place += j - i;
    i = j;
  }
  return paid;
}

// DaWiz standings order (rule 9 on the Rules page): total points, then points per game, then goals (all high to
// low), then games played (low to high). Owners equal on all four are tied.
const exactPpg = (o) => (o.gp ? o.tp / o.gp : 0);
export const byStandings = (x, y) => y.tp - x.tp || exactPpg(y) - exactPpg(x) || y.g - x.g || x.gp - y.gp;
export const standingsKey = (o) => `${o.tp}|${exactPpg(o)}|${o.g}|${o.gp}`;

// Round money: in each draft round, the active players with at least 1 point are ranked by TP and the
// top four places pay these amounts (ties split, see payPlaces). Returns playerId -> payout.
const ROUND_PAY = [3.0, 2.26, 1.5, 0.74];

export function roundMoney(owners) {
  const pay = new Map();
  const rounds = new Set(owners.flatMap((o) => o.players.map((p) => p.round)));
  for (const r of rounds) {
    const ranked = owners
      .map((o) => o.players.find((p) => p.round === r))
      .filter((p) => p && p.tp > 0)
      .sort((x, y) => y.tp - x.tp);
    payPlaces(ranked, ROUND_PAY, (p) => p.tp, (p) => p.id, pay);
  }
  return pay;
}

export default async () => {
  const today = etDate();
  const yesterday = etDate(-1);
  const season = seasonId();

  // Without season totals there is no page. If only last night or today's games fail, show the rest and say so.
  const failed = [];
  const or = (what, instead) => (e) => (console.warn(`standings: ${what}: ${e.message}`), failed.push(what), instead);
  const [{ rows: totals, savedAt }, overnight, week, gamesPlayed] = await Promise.all([
    seasonTotalsOrBackup({ ids: poolIds }),
    dayLines(yesterday, poolIds).catch(or("last night's points", [])),
    weekGames().catch(or("today's games", [])),
    teamGamesPlayed().catch(() => new Map()), // only for games left (The Chase)
  ]);
  const notice = [
    savedAt && `The NHL's stats aren't loading right now, so these are saved from ${new Date(savedAt).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "2-digit" })} ET.`,
    failed.length && `Missing for now: ${failed.join(" and ")}.`,
  ].filter(Boolean).join(" ");
  const teamLeft = new Map([...gamesPlayed].map(([team, gp]) => [team, SEASON_GAMES - gp])); // regular-season games left

  const byId = new Map(totals.map((p) => [p.playerId, p]));
  const lastNight = new Map(overnight.map((p) => [p.playerId, p]));
  // team -> that team's game today: opponent, home/away and UTC start time. Finished games still count.
  const todaysGames = new Map();
  for (const g of week.filter((x) => x.date === today)) {
    todaysGames.set(g.away, { start: g.start, opp: g.home, home: false });
    todaysGames.set(g.home, { start: g.start, opp: g.away, home: true });
  }

  const withStats = (list) =>
    Promise.all(
      list.map(async (pl) => {
        const s = byId.get(pl.id);
        const o = lastNight.get(pl.id);
        const team = s ? s.teamAbbrevs.split(",").pop().trim() : await currentTeam(pl.id);
        const game = team ? todaysGames.get(team) : undefined;
        return {
          ...pl,
          team,
          gp: s?.gamesPlayed ?? 0,
          g: s?.goals ?? 0,
          a: s?.assists ?? 0,
          tp: s?.points ?? 0,
          ogp: o?.gamesPlayed ?? 0,
          otp: o?.points ?? 0,
          left: teamLeft.get(team) ?? 0, // team's games left: an upper bound for the player (injuries, scratches)
          tonight: !!game, // has a game today
          ...(game && { game }),
        };
      })
    );

  // Bench players are shown but never counted toward an owner's totals.
  const owners = await Promise.all(
    rosters.map(async ({ owner, players, bench = [] }) => {
      const [detailed, benchDetailed] = await Promise.all([withStats(players), withStats(bench)]);
      const sum = (k) => detailed.reduce((n, p) => n + p[k], 0);
      const gp = sum("gp");
      const tp = sum("tp");
      return {
        owner,
        gp,
        g: sum("g"),
        a: sum("a"),
        tp,
        ppg: gp ? Math.round((tp / gp) * 100) / 100 : 0,
        ogp: sum("ogp"),
        otp: sum("otp"),
        left: sum("left"),
        tonight: detailed.filter((p) => p.tonight).length,
        players: detailed, // feed order (draft round 1..n)
        bench: benchDetailed.map((p) => ({ ...p, timesPicked: benchCounts.get(p.id) })), // feed order (B1..Bn)
      };
    })
  );

  const rm = roundMoney(owners);
  for (const o of owners) {
    for (const p of o.players) p.rm = rm.get(p.id) ?? 0;
    o.rm = cents(o.players.reduce((n, p) => n + p.rm, 0));
  }

  owners.sort((x, y) => byStandings(x, y) || x.owner.localeCompare(y.owner));

  return new Response(JSON.stringify({ asOf: today, overnightDate: yesterday, season, ...(notice && { notice }), owners }), {
    headers: {
      "content-type": "application/json",
      "cache-control": "public, max-age=60, s-maxage=120",
    },
  });
};

export const config = { path: "/api/standings" };
