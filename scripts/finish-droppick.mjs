// After the midseason drop/pick: puts the finished event into the project's files, so the next publish shows the new
// teams. Reads the event straight from the site (nothing to download), then:
//   1. saves it as public/droppick.json, the permanent record
//   2. writes the new teams to data/teamFeed.csv
//   3. freezes the Half-Way Point winners (HALFWAY_PAID in netlify/functions/money.mjs), from the teams before the event
//   4. rebuilds netlify/functions/rosters.json and checks it against the board
// It doesn't commit, push or publish. `git restore .` takes back everything but the record file.
//
//   node scripts/finish-droppick.mjs           the real event, from the live site
//   node scripts/finish-droppick.mjs --test    a rehearsal on the test site: works on a copy in .netlify/finish-test
//   --site https://...                         read the event from another address
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { replay, teamFeed } from "../public/droppick-core.mjs";
import { HALFWAY, HALF_PAY } from "../netlify/functions/money.mjs";
import { byStandings, payPlaces, standingsKey } from "../netlify/functions/standings.mjs";

const LIVE_SITE = "https://dawiz-ui.netlify.app";
const TEST_SITE = "https://dawizuidev.netlify.app";

const { values: args } = parseArgs({ options: { test: { type: "boolean" }, site: { type: "string" } } });
const site = (args.site ?? (args.test ? TEST_SITE : LIVE_SITE)).replace(/\/$/, "");
const stop = (why) => { console.error(`\nStopped, nothing was changed. ${why}`); process.exit(1); };
const getJson = async (path) => {
  const r = await fetch(site + path).catch((e) => stop(`Couldn't reach ${site} (${e.cause?.code ?? e.message}).`));
  return r.json().catch(() => stop(`${site}${path} didn't answer with the event (status ${r.status}).`));
};

// ---------- the event ----------
console.log(`Reading the drop/pick from ${site} ...`);
const log = await getJson("/api/droppick");
if (log.status === "none") stop("There's no drop/pick on that site.");
const start = await getJson("/api/droppick?part=start");
if (start.id !== log.id) stop("The event changed while it was being read. Run this again.");
const state = replay(start, log.entries);
if (!state.done) stop(`The drop/pick isn't finished: ${state.turn.owner} is on the clock in round ${state.turn.round}.`);
if (!args.test && start.asOf !== HALFWAY) {
  stop(`That event uses stats as of ${start.asOf}, not the halfway date (${HALFWAY}), so it looks like a rehearsal. Add --test to try it on a copy.`);
}

// ---------- where to write ----------
let root = new URL("../", import.meta.url);
if (args.test) {
  const copy = new URL(".netlify/finish-test/", root);
  rmSync(copy, { recursive: true, force: true });
  for (const dir of ["data", "netlify", "public", "scripts"]) cpSync(new URL(dir, root), new URL(dir, copy), { recursive: true });
  root = copy;
}
const file = (path) => new URL(path, root);
const read = (path) => readFileSync(file(path), "utf8");

// The event must have started from the teams now in the project (or have been put in already: then this just redoes it).
const teamsOf = (list) => JSON.stringify(list.map((o) => [o.owner, o.players.map((p) => [p.round, p.id]), o.bench.map((p) => p.id ?? p)]));
const current = teamsOf(JSON.parse(read("netlify/functions/rosters.json")));
const after = teamsOf(start.owners.map((o) => state.teams.get(o.owner)));
if (current !== teamsOf(start.owners) && current !== after) {
  stop("The teams in this project aren't the ones the drop/pick started from. Get the latest version from GitHub first.");
}
const money = read("netlify/functions/money.mjs");
const PAID = /^const HALFWAY_PAID = .*;$/m;
if (!PAID.test(money)) stop("Couldn't find HALFWAY_PAID in netlify/functions/money.mjs.");

// ---------- write ----------
const halfway = [...state.halfway].sort(byStandings);
const paid = Object.fromEntries(payPlaces(halfway, HALF_PAY, standingsKey, (o) => o.owner));
const hadRecord = existsSync(file("public/droppick.json"));
writeFileSync(file("public/droppick.json"), JSON.stringify({ start, entries: log.entries }));
writeFileSync(file("data/teamFeed.csv"), teamFeed(start, state));
writeFileSync(file("netlify/functions/money.mjs"), money.replace(PAID, () => `const HALFWAY_PAID = ${JSON.stringify(paid)};`));
console.log("Rebuilding the rosters ...");
execFileSync(process.execPath, [fileURLToPath(file("scripts/build-rosters.mjs"))], { stdio: "inherit" });
if (teamsOf(JSON.parse(read("netlify/functions/rosters.json"))) !== after) {
  console.error("\nPROBLEM: the rebuilt rosters don't match the board. Don't publish. `git restore .` puts the old files back.");
  process.exit(1);
}

// ---------- report ----------
const name = (id) => state.stat(id).name;
console.log(`\nThe drop/pick (stats as of ${start.asOf}):`);
for (const r of state.rows) {
  console.log(`  Round ${r.round}  ${r.owner.padEnd(8)} ${r.pass ? "passed" : `${name(r.drop)} -> ${name(r.pick)} (${r.before} -> ${r.after})`}`);
}
console.log(`\nHalf-Way Point winners: ${Object.entries(paid).map(([o, d]) => `${o} $${d}`).join(", ")}`);
console.log(`The new teams match the board.${hadRecord ? " (An earlier public/droppick.json was replaced.)" : ""}`);
console.log(args.test
  ? `\nThis was a test: the results are in ${fileURLToPath(root)} and the real files weren't touched.`
  : "\nNext: check the site with `node server.mjs`, then commit, push and publish (README, Midseason drop/pick, Afterwards).");
