// Local dev server: node server.mjs  ->  http://localhost:8888
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import standings from "./netlify/functions/standings.mjs";
import overnight from "./netlify/functions/overnight.mjs";
import undrafted from "./netlify/functions/undrafted.mjs";
import hot from "./netlify/functions/hot.mjs";
import nhlteam from "./netlify/functions/nhlteam.mjs";
import money from "./netlify/functions/money.mjs";
import injuries from "./netlify/functions/injuries.mjs";
import status from "./netlify/functions/status.mjs";
import droppick from "./netlify/functions/droppick.mjs";

// Organizer password for the drop/pick page when testing locally (Netlify uses the DROPPICK_KEY environment variable).
process.env.DROPPICK_KEY ??= "local";

const api = { "/api/standings": standings, "/api/overnight": overnight, "/api/undrafted": undrafted, "/api/hot": hot, "/api/nhlteam": nhlteam, "/api/money": money, "/api/injuries": injuries, "/api/droppick": droppick, "/api/status": status };
const types = { html: "text/html", css: "text/css", js: "text/javascript", mjs: "text/javascript", json: "application/json", png: "image/png" };

createServer(async (req, res) => {
  const path = req.url.split("?")[0];
  if (api[path]) {
    try {
      // Like Netlify: the request, for ?query and (drop/pick organizer) a POST body.
      const body = req.method === "POST" ? Buffer.concat(await Array.fromAsync(req)) : undefined;
      const r = await api[path](new Request(`http://localhost${req.url}`, { method: req.method, headers: req.headers, body }));
      res.writeHead(r.status, Object.fromEntries(r.headers));
      return res.end(await r.text());
    } catch (e) {
      res.writeHead(500).end(String(e));
      return;
    }
  }
  try {
    // Mirror Netlify: "/" -> index.html; "/overnight.html" etc. served as-is.
    const file = path === "/" ? "index.html" : path.slice(1);
    const body = await readFile(new URL(`./public/${file}`, import.meta.url));
    res.writeHead(200, { "content-type": types[file.split(".").pop()] ?? "text/plain" });
    res.end(body);
  } catch {
    res.writeHead(404).end("not found");
  }
}).listen(8888, () => console.log("http://localhost:8888"));
