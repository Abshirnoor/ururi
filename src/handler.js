// One web-standard handler (Request in, Response out) for everything that isn't a plain page.
// The Mac server (src/server.js) and the Vercel function (api/[action].js) both call it.
import "./env.js";
import { ACTIONS, calendar } from "./api.js";
import * as store from "./store.js";

const SAFE = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY" };
const COOKIE = "ur_session";
const fail = (status, message) => Object.assign(new Error(message), { status });

const cookieOf = (request) => (request.headers.get("cookie") ?? "").split(/;\s*/).map((c) => c.split("=")).find(([k]) => k === COOKIE)?.[1] ?? "";
const setCookie = (request, token) =>
  `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${token ? 30 * 24 * 3600 : 0}${request.headers.get("x-forwarded-proto") === "https" ? "; Secure" : ""}`;
const json = (status, body, extra = {}) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...SAFE, ...extra } });

export async function handle(request, ip = "local") {
  const url = new URL(request.url);
  const name = url.pathname.split("/").filter(Boolean).pop() || "";

  // The calendar address phones subscribe to. The long token in it is the key; there is no log-in.
  if (name === "calendar" && request.method === "GET") {
    const ics = await calendar(url.searchParams.get("token"), url.searchParams.get("all") === "1").catch(() => null);
    if (!ics) return new Response("Not found", { status: 404, headers: SAFE });
    return new Response(ics, { headers: { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": 'inline; filename="ururi.ics"', "Cache-Control": "no-store", ...SAFE } });
  }

  const action = ACTIONS[`${request.method} ${name}`];
  if (!action) return json(404, { error: "Not found" });
  try {
    let body = {};
    if (request.method !== "GET") {
      // Only JSON sent by our own pages is accepted (this also blocks forms on other websites).
      if (!/^application\/json/.test(request.headers.get("content-type") ?? "")) throw fail(400, "Bad request.");
      const raw = await request.text();
      if (raw.length > 100 * 1024) throw fail(413, "That's too much text.");
      try {
        body = JSON.parse(raw || "{}");
      } catch {
        throw fail(400, "Bad request.");
      }
      if (!body || typeof body !== "object" || Array.isArray(body)) throw fail(400, "Bad request.");
    }
    const token = cookieOf(request);
    const result = await action({ body, token, user: await store.userFromSession(token), ip });
    // Logging in or out comes back as `session`; it goes into a cookie the page's scripts can't read.
    const { session, ...rest } = result ?? {};
    return json(200, rest, session !== undefined ? { "Set-Cookie": setCookie(request, session) } : {});
  } catch (err) {
    if (!err.status) console.error(name, err);
    return json(err.status ?? 500, { error: err.status ? err.message : "Something went wrong. Please try again." });
  }
}

// The visitor's address, from the header Vercel (or a proxy) sets.
export const clientIp = (headers) => String(headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
