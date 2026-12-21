import { SOURCE, checkServices, etDate, probe, seasonId, teamGamesPlayed } from "../lib/nhl.mjs";
import { load, storageWorks } from "../lib/store.mjs";
import { replay } from "../../public/droppick-core.mjs";
import { ESPN } from "./injuries.mjs";
import { HALFWAY, halfwayFrozen } from "./money.mjs";
import { storage } from "./droppick.mjs";
import { SEASON_GAMES } from "./standings.mjs";

// The Admin page (admin.html): how the site is doing. Only looks, never changes anything.
// POST { key } -> the facts below; key = the organizer password (DROPPICK_KEY), the same one as the drop/pick.
// The page decides what is fine and what needs attention.
const DAYS = 14; // finished days the morning job keeps up to date (saveMorning's `back`)
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

// The live drop/pick event, if there is one
async function event() {
  try {
    const db = await storage();
    const [start, log] = await Promise.all([db.get("start"), db.get("log")]);
    if (!start) return { status: "none" };
    const entries = log?.entries ?? [];
    return { status: replay(start, entries).done ? "done" : "live", asOf: start.asOf, started: start.id, choices: entries.length };
  } catch {
    return { status: "unknown" };
  }
}

export default async (req) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const body = await req.json().catch(() => null);
  const key = process.env.DROPPICK_KEY;
  if (!key) return json({ error: "The Admin page is turned off: DROPPICK_KEY isn't set on this site." }, 403);
  if (body?.key !== key) return json({ error: "Wrong organizer password." }, 403);

  const dates = Array.from({ length: DAYS }, (_, i) => etDate(-1 - i)); // yesterday first
  const [works, run, days, lastNight, halfway, totals, services, injuries, dropPick, teams] = await Promise.all([
    storageWorks(),
    load("morning-run"),
    Promise.all(dates.map((d) => load(`day-${d}`))),
    load(`asof-${dates[0]}`),
    load(`asof-${HALFWAY}`),
    load(`totals-${seasonId()}`),
    checkServices(),
    probe(ESPN, (d) => Array.isArray(d.injuries)),
    event(),
    teamGamesPlayed().catch(() => null),
  ]);
  return json({
    now: Date.now(),
    today: etDate(),
    hour: Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }).format()),
    storage: works,
    source: SOURCE,
    services: { ...services, injuries: { ok: injuries.ok, error: injuries.error } },
    totalsAt: totals?.at ?? null,
    morning: run && { at: run.at, ...run.data },
    yesterday: dates[0],
    totalsSaved: !!lastNight,
    days: DAYS,
    missing: dates.filter((_, i) => !days[i]?.data.final),
    halfway: { date: HALFWAY, saved: !!halfway, frozen: halfwayFrozen() },
    dropPick,
    // League games: each counts for two teams
    games: teams?.size ? { played: [...teams.values()].reduce((n, gp) => n + gp, 0) / 2, total: (teams.size * SEASON_GAMES) / 2 } : null,
    seasonEnd: services.web.end,
  });
};

export const config = { path: "/api/status" };
