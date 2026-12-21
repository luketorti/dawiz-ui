// Small shared storage for the functions: Netlify Blobs on Netlify, files under .netlify/ when run locally.
// Storage is only ever a saved copy of NHL data, so if it's unavailable the pages carry on without it.
// (The drop/pick keeps its own storage code: its data is not a copy of anything.)
const onNetlify = () => !!globalThis.Netlify;
const blobs = async () => (await import("@netlify/blobs")).getStore({ name: "nhl", consistency: "strong" });
const file = (key) => new URL(`../../.netlify/nhl-${key}.json`, import.meta.url);
const warn = (what, e) => console.warn(`storage: ${what} failed: ${e.message}`);

export async function load(key) {
  try {
    if (onNetlify()) return await (await blobs()).get(key, { type: "json" });
    const { readFile } = await import("node:fs/promises");
    return JSON.parse(await readFile(file(key), "utf8").catch(() => "null"));
  } catch (e) {
    warn(`reading ${key}`, e);
    return null;
  }
}

// Whether the storage answers at all (load() can't tell "nothing saved" from "storage is down"). For the Admin page.
export async function storageWorks() {
  try {
    if (onNetlify()) await (await blobs()).get("schedule");
    return true;
  } catch (e) {
    warn("the check", e);
    return false;
  }
}

export async function save(key, value) {
  try {
    if (onNetlify()) return void (await (await blobs()).setJSON(key, value));
    const { mkdir, writeFile } = await import("node:fs/promises");
    await mkdir(new URL("../../.netlify/", import.meta.url), { recursive: true });
    await writeFile(file(key), JSON.stringify(value));
  } catch (e) {
    warn(`saving ${key}`, e);
  }
}

// Only one function at a time may refresh a key. true = it's yours for `ms`; false = someone else is at
// it; "failed" = someone tried less than a minute ago and it didn't work.
// Locally there is one process, and shared() in nhl.mjs already joins its own simultaneous requests.
export async function claim(key, ms) {
  if (!onNetlify()) return true;
  try {
    const s = await blobs();
    const name = `claim-${key}`;
    const held = await s.getWithMetadata(name, { type: "json" });
    if (held && held.data.until > Date.now()) return held.data.failed ? "failed" : false;
    const { modified } = await s.setJSON(name, { until: Date.now() + ms }, held ? { onlyIfMatch: held.etag } : { onlyIfNew: true });
    return modified;
  } catch (e) {
    warn(`claiming ${key}`, e);
    return true;
  }
}

// Ends a claim now, or holds it for `ms` more (after a failure, so every visitor doesn't retry at once).
export async function release(key, ms = 0) {
  if (!onNetlify()) return;
  try {
    await (await blobs()).setJSON(`claim-${key}`, { until: Date.now() + ms, failed: ms > 0 });
  } catch (e) {
    warn(`releasing ${key}`, e);
  }
}
