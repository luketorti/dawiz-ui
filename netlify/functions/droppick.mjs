import rosters from "./rosters.json" with { type: "json" };
import bible from "../lib/bible.json" with { type: "json" };
import { etDate, seasonId, skaterStats } from "../lib/nhl.mjs";
import { HALFWAY } from "./money.mjs";
import { check, replay } from "../../public/droppick-core.mjs";

// Live midseason drop/pick (droppick.html). The event lives in two stored values:
//   start  the frozen snapshot: rosters at the start and every player's season totals at the halfway date
//   log    { v, entries }: the choices so far; v goes up on every change, so pages only redraw when it moves
// GET            -> { status: "none" } or { status: "live" | "done", id, v, entries }   (polled by the page)
// GET ?part=start -> the snapshot (fetched once per page load)
// POST { key, action, ... } -> organizer only (key = the DROPPICK_KEY environment variable):
//   start { asOf? }       take the snapshot and open the event
//   enter { v, entry }    record one choice (checked against the rules; v must match, so a double tap can't add two)
//   undo  { v }           remove the last choice
//   reset { confirm: "RESET" }  delete the event (for rehearsals)
// Storage: Netlify Blobs on Netlify (strong consistency, so every phone sees a choice at once); a file under
// .netlify/ when run by server.mjs.

const MAX_COST = 2.5; // same limit as the Undrafted page
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

async function storage() {
  if (globalThis.Netlify) {
    const { getStore } = await import("@netlify/blobs");
    const s = getStore({ name: "droppick", consistency: "strong" });
    return { get: (k) => s.get(k, { type: "json" }), set: (k, v) => s.setJSON(k, v), del: (k) => s.delete(k) };
  }
  const fs = await import("node:fs/promises");
  const file = (k) => new URL(`../../.netlify/droppick-${k}.json`, import.meta.url);
  return {
    get: (k) => fs.readFile(file(k), "utf8").then(JSON.parse, () => null),
    set: async (k, v) => { await fs.mkdir(new URL("../../.netlify/", import.meta.url), { recursive: true }); await fs.writeFile(file(k), JSON.stringify(v)); },
    del: (k) => fs.rm(file(k), { force: true }),
  };
}

// Every skater's season totals up to asOf (one paged NHL call; a second one for teams, which an aggregate query
// leaves out), plus pool players who hadn't played by then.
async function snapshot(asOf) {
  const rows = await skaterStats(`isAggregate=true&cayenneExp=${encodeURIComponent(`seasonId=${seasonId(asOf)} and gameDate<="${asOf}" and gameTypeId=2`)}`);
  const teams = await skaterStats(`cayenneExp=${encodeURIComponent(`seasonId=${seasonId(asOf)} and gameTypeId=2`)}`);
  const teamOf = new Map(teams.data.map((p) => [p.playerId, p.teamAbbrevs?.split(",").pop().trim() ?? null]));
  const stats = {};
  for (const p of rows.data) {
    stats[p.playerId] = {
      name: p.skaterFullName, pos: bible[p.playerId]?.pos ?? p.positionCode, team: teamOf.get(p.playerId) ?? null,
      cost: bible[p.playerId]?.cost ?? null, gp: p.gamesPlayed, g: p.goals, a: p.assists, tp: p.points,
    };
  }
  // Pool players: the roster's name, bible position and price (with freebie prices) win.
  for (const r of rosters) {
    for (const p of [...r.players, ...(r.bench ?? [])]) {
      stats[p.id] = { ...(stats[p.id] ?? { team: null, gp: 0, g: 0, a: 0, tp: 0 }), name: p.name, pos: p.pos, cost: p.cost ?? null };
    }
  }
  return {
    id: new Date().toISOString(),
    asOf,
    maxCost: MAX_COST,
    owners: rosters.map((r) => ({ owner: r.owner, players: r.players.map((p) => ({ id: p.id, round: p.round })), bench: (r.bench ?? []).map((p) => p.id) })),
    stats,
  };
}

export default async (req) => {
  const db = await storage();
  const url = new URL(req.url);

  if (req.method === "GET") {
    if (url.searchParams.get("part") === "start") {
      const start = await db.get("start");
      return start ? json(start) : json({ status: "none" }, 404);
    }
    const [start, log] = await Promise.all([db.get("start"), db.get("log")]);
    if (!start) return json({ status: "none", halfway: HALFWAY });
    const entries = log?.entries ?? [];
    return json({ status: replay(start, entries).done ? "done" : "live", id: start.id, v: log?.v ?? 0, entries });
  }

  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const body = await req.json().catch(() => ({}));
  const key = process.env.DROPPICK_KEY;
  if (!key) return json({ error: "Organizer entry is turned off: DROPPICK_KEY isn't set on this site." }, 403);
  if (body.key !== key) return json({ error: "Wrong organizer password." }, 403);

  if (body.action === "start") {
    if (await db.get("start")) return json({ error: "The drop/pick has already started." }, 409);
    // Default: the halfway date. Never later than yesterday (the last complete day), so a rehearsal before the
    // halfway date uses the stats so far.
    const asOf = [/^\d{4}-\d{2}-\d{2}$/.test(body.asOf ?? "") ? body.asOf : HALFWAY, etDate(-1)].sort()[0];
    const start = await snapshot(asOf);
    await db.set("start", start);
    await db.set("log", { v: 0, entries: [] });
    return json({ ok: true, id: start.id, v: 0 });
  }

  if (body.action === "reset") {
    if (body.confirm !== "RESET") return json({ error: "Not confirmed." }, 400);
    await Promise.all([db.del("start"), db.del("log")]);
    return json({ ok: true });
  }

  const [start, log] = await Promise.all([db.get("start"), db.get("log")]);
  if (!start || !log) return json({ error: "The drop/pick hasn't started." }, 409);
  if (body.v !== log.v) return json({ error: "Someone else changed the board. It has been reloaded: check it and try again.", v: log.v }, 409);

  if (body.action === "undo") {
    if (!log.entries.length) return json({ error: "Nothing to undo." }, 400);
    log.entries.pop();
  } else if (body.action === "enter") {
    const e = body.entry ?? {};
    const entry = e.pass
      ? { round: Number(e.round), owner: String(e.owner), pass: true }
      : { round: Number(e.round), owner: String(e.owner), drop: Number(e.drop), pick: Number(e.pick) };
    const problem = check(start, replay(start, log.entries), entry);
    if (problem) return json({ error: problem }, 400);
    log.entries.push(entry);
  } else {
    return json({ error: "Unknown action." }, 400);
  }
  log.v++;
  await db.set("log", log);
  return json({ ok: true, v: log.v, entries: log.entries });
};

export const config = { path: "/api/droppick" };
