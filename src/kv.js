// The one place data is kept: a tiny key → value store with two homes.
//   On Vercel (or anywhere the Redis settings exist): Upstash Redis, over its web API.
//   On your Mac without those settings: one small file per key in data/kv/.
// Values are any JSON. A "set" is a list of unique strings (used for the list of account ids).
import "./env.js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const dataDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "data");

// Vercel's Upstash integration names them KV_REST_API_*; Upstash itself says UPSTASH_REDIS_REST_*.
const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
export const usingRedis = Boolean(URL_ && TOKEN);
const PREFIX = "ur:"; // so this app can share a database with another one

async function redis(...command) {
  const res = await fetch(URL_, { method: "POST", headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify(command), signal: AbortSignal.timeout(15_000) });
  const out = await res.json().catch(() => ({}));
  if (!res.ok || out.error) throw new Error(`Database: ${out.error ?? res.status}`);
  return out.result;
}

const dir = path.join(dataDir, "kv");
const fileOf = (key) => path.join(dir, `${encodeURIComponent(key)}.json`);
const readFile = (key) => {
  try {
    const { value, expires } = JSON.parse(fs.readFileSync(fileOf(key), "utf8"));
    return expires && expires < Date.now() ? null : value;
  } catch {
    return null;
  }
};
const writeFile = (key, value, ex) => {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(`${fileOf(key)}.tmp`, JSON.stringify({ value, expires: ex ? Date.now() + ex * 1000 : 0 }), { mode: 0o600 });
  fs.renameSync(`${fileOf(key)}.tmp`, fileOf(key));
};

export const kv = usingRedis
  ? {
      get: async (key) => {
        const raw = await redis("GET", PREFIX + key);
        return raw == null ? null : JSON.parse(raw);
      },
      // ex: seconds until it disappears by itself (used for log-in sessions)
      set: (key, value, ex) => redis("SET", PREFIX + key, JSON.stringify(value), ...(ex ? ["EX", ex] : [])),
      del: (key) => redis("DEL", PREFIX + key),
      add: (key, member) => redis("SADD", PREFIX + key, member),
      remove: (key, member) => redis("SREM", PREFIX + key, member),
      members: (key) => redis("SMEMBERS", PREFIX + key),
    }
  : {
      get: async (key) => readFile(key),
      set: async (key, value, ex) => writeFile(key, value, ex),
      del: async (key) => fs.rmSync(fileOf(key), { force: true }),
      add: async (key, member) => writeFile(key, [...new Set([...(readFile(key) ?? []), member])]),
      remove: async (key, member) => writeFile(key, (readFile(key) ?? []).filter((m) => m !== member)),
      members: async (key) => readFile(key) ?? [],
    };
