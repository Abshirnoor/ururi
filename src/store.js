// Accounts, log-in sessions and workspaces. Everything goes through src/kv.js, so the same code
// works with files on your Mac and with Redis online.
//   user:<id>       the account             email:<email> → user id
//   cal:<token>     → user id (calendar link)   session:<hash> → user id, gone after 30 days
//   ws:<id>         one workspace: its people, projects, tasks, indicators, activity
//   join:<code>     → workspace id (the invite link)
import crypto from "node:crypto";
import { kv } from "./kv.js";

const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const hashPassword = (password, salt = crypto.randomBytes(16).toString("hex")) => ({ salt, hash: crypto.scryptSync(password, salt, 64).toString("hex") });
const clean = (email) => String(email ?? "").trim().toLowerCase();

export const getUser = (id) => (id ? kv.get(`user:${id}`) : null);
export const findByEmail = async (email) => getUser(await kv.get(`email:${clean(email)}`));
export const userFromCalToken = async (token) => (/^[a-f0-9]{48}$/.test(token ?? "") ? getUser(await kv.get(`cal:${token}`)) : null);

export async function createUser({ email, password, name, wsId }) {
  const user = { id: crypto.randomUUID(), email: clean(email), name, pass: hashPassword(password), wsId, calToken: crypto.randomBytes(24).toString("hex"), created: new Date().toISOString() };
  await kv.set(`user:${user.id}`, user);
  await kv.set(`email:${user.email}`, user.id);
  await kv.set(`cal:${user.calToken}`, user.id);
  return user;
}

export const saveUser = (user) => kv.set(`user:${user.id}`, user);
export async function changeEmail(user, email) {
  await kv.del(`email:${user.email}`);
  user.email = clean(email);
  await kv.set(`email:${user.email}`, user.id);
}
export const setPassword = (user, password) => {
  user.pass = hashPassword(password);
};

export async function deleteUser(id) {
  const user = await getUser(id);
  if (!user) return;
  await kv.del(`user:${id}`);
  await kv.del(`email:${user.email}`);
  await kv.del(`cal:${user.calToken}`);
}

export function checkPassword(user, password) {
  const tried = Buffer.from(hashPassword(password, user.pass.salt).hash, "hex");
  return crypto.timingSafeEqual(tried, Buffer.from(user.pass.hash, "hex"));
}

// Sessions: the browser holds a random token in a cookie; we keep only its hash.
const MONTH = 30 * 24 * 60 * 60;
export async function createSession(userId) {
  const token = crypto.randomBytes(32).toString("hex");
  await kv.set(`session:${sha(token)}`, userId, MONTH);
  return token;
}
export const userFromSession = async (token) => (token ? getUser(await kv.get(`session:${sha(token)}`)) : null);
export const endSession = async (token) => (token ? kv.del(`session:${sha(token)}`) : null);

export const getWs = (id) => (id ? kv.get(`ws:${id}`) : null);
export const saveWs = (ws) => kv.set(`ws:${ws.id}`, ws);
export const wsFromCode = async (code) => (/^[\w-]{6,40}$/.test(code ?? "") ? getWs(await kv.get(`join:${code}`)) : null);
export async function deleteWs(ws) {
  await kv.del(`ws:${ws.id}`);
  await kv.del(`join:${ws.joinCode}`);
}
export async function createWs(name) {
  const ws = { id: crypto.randomUUID(), name, joinCode: crypto.randomBytes(9).toString("base64url"), created: new Date().toISOString(), members: [], projects: [], tasks: [], indicators: [], activity: [], mail: [] };
  await saveWs(ws);
  await kv.set(`join:${ws.joinCode}`, ws.id);
  return ws;
}
