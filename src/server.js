// URURI on your Mac: npm start → http://localhost:3300
// Pages come from public/, everything under /api/ goes to src/handler.js (same as on Vercel).
import "./env.js";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { handle } from "./handler.js";
import { usingRedis } from "./kv.js";
import { mailConnected } from "./mail.js";

const PORT = Number(process.env.PORT ?? 3300);
const HOST = process.env.HOST ?? "127.0.0.1";
const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public");
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png" };
const SAFE = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY" };

const server = http.createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url, "http://localhost");
    if (/^\/api\/[a-z]+$/.test(pathname)) {
      const body = ["GET", "HEAD"].includes(req.method) ? undefined : await new Response(req).text().catch(() => "");
      const headers = new Headers(Object.entries(req.headers).filter(([, v]) => typeof v === "string"));
      const ip = String(req.headers["x-forwarded-for"] ?? "").split(",")[0].trim() || req.socket.remoteAddress || "local";
      const response = await handle(new Request(`http://localhost${req.url}`, { method: req.method, headers, body }), ip);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      return res.end(await response.text());
    }
    const name = pathname === "/" ? "/index.html" : pathname;
    const file = path.normalize(path.join(publicDir, name));
    if (file.startsWith(publicDir + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
      res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] ?? "application/octet-stream", "Cache-Control": "no-cache", ...SAFE });
      return res.end(fs.readFileSync(file));
    }
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not found");
  } catch (err) {
    console.error(err);
    res.writeHead(500, { "Content-Type": "text/plain" });
    res.end("Something went wrong");
  }
});

server.listen(PORT, HOST, () => {
  console.log(`URURI → http://localhost:${PORT} (data in ${usingRedis ? "Redis" : "data/kv on this Mac"})`);
  if (!mailConnected()) console.log("Note: no email service is connected. Emails are saved in data/outbox/ instead of being sent.");
});
