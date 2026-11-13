// Everything the pages ask the server for. Each action gets { body, user, token, ip } and returns
// data, or throws bad(status, message) with words the person can read.
import crypto from "node:crypto";
import * as store from "./store.js";
import { deliver, taskMail, mailConnected } from "./mail.js";
import { PROJECT_STATUS, TASK_STATUS, TEMPLATES, BIN_DAYS, reportHtml, ymd, addDays, niceDate } from "../public/shared.js";

export const bad = (status, message) => Object.assign(new Error(message), { status });

// Soft limits kept in memory (log-in guesses, new accounts, emailed reports).
const hits = new Map();
function limit(key, max, minutes, message) {
  const now = Date.now();
  const span = minutes * 60_000;
  const recent = (hits.get(key) ?? []).filter((t) => now - t < span);
  if (recent.length >= max) throw bad(429, message);
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) for (const [k, v] of hits) if (v.every((t) => now - t > span)) hits.delete(k);
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const str = (v, max = 200) => String(v ?? "").trim().slice(0, max);
const date = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v ?? "") ? v : "");
const num = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : 0);
const emails = (v) => [...new Set(String(Array.isArray(v) ? v.join(",") : v ?? "").toLowerCase().split(/[\s,;]+/).filter((e) => EMAIL.test(e) && e.length <= 200))].slice(0, 10);
const id = () => crypto.randomUUID();
const now = () => new Date().toISOString();

// ---------- The bin ----------
// A deleted project is only marked (trashedAt). It stays restorable for 30 days, then it is erased.
const erase = (ws, p) => {
  ws.projects = ws.projects.filter((x) => x !== p);
  ws.tasks = ws.tasks.filter((t) => t.projectId !== p.id);
  ws.indicators = ws.indicators.filter((i) => i.projectId !== p.id);
  ws.activity = ws.activity.filter((a) => a.projectId !== p.id);
};
// Erase what has been in the bin too long. Returns true when something changed.
function tidy(ws) {
  let changed = false;
  for (const p of ws.projects) {
    if (p.status === "cancelled") {
      // "Cancelled" used to be a status; those projects now live in the bin.
      p.status = "on_hold";
      p.trashedAt ??= now();
      changed = true;
    }
  }
  const cutoff = Date.now() - BIN_DAYS * 86_400_000;
  for (const p of ws.projects.filter((x) => x.trashedAt && Date.parse(x.trashedAt) < cutoff)) {
    erase(ws, p);
    changed = true;
  }
  return changed;
}
// The workspace as the pages, reports and calendar should see it: binned projects and everything
// inside them are left out, and listed separately under `bin`.
function live(ws) {
  const binned = ws.projects.filter((p) => p.trashedAt);
  const gone = new Set(binned.map((p) => p.id));
  return {
    ...ws,
    projects: ws.projects.filter((p) => !p.trashedAt),
    tasks: ws.tasks.filter((t) => !gone.has(t.projectId)),
    indicators: ws.indicators.filter((i) => !gone.has(i.projectId)),
    activity: ws.activity.filter((a) => !gone.has(a.projectId)),
    bin: binned.map((p) => ({ id: p.id, name: p.name, description: p.description, trashedAt: p.trashedAt, trashedBy: p.trashedBy ?? "", tasks: ws.tasks.filter((t) => t.projectId === p.id).length })).sort((a, b) => b.trashedAt.localeCompare(a.trashedAt)),
  };
}

// What the pages get after every action: who you are and the whole workspace.
async function view(user, ws) {
  ws ??= await store.getWs(user.wsId);
  if (ws && tidy(ws)) await store.saveWs(ws);
  const m = ws?.members.find((x) => x.id === user.id);
  if (!m) throw bad(401, "Please log in first.");
  return { me: { id: user.id, name: user.name, email: user.email, role: m.role, avatar: m.avatar ?? "", mailAssigned: !m.noAssignMail }, ws: live(ws), calPath: `/api/calendar?token=${user.calToken}`, mailOn: mailConnected() };
}

// Read the workspace, let `fn` change it, send any emails it queued, save, and answer with the new view.
async function change(user, fn) {
  if (!user) throw bad(401, "Please log in first.");
  const ws = await store.getWs(user.wsId);
  if (!ws?.members.some((m) => m.id === user.id)) throw bad(401, "Please log in first.");
  tidy(ws);
  const mails = [];
  const extra = await fn(ws, mails);
  for (const mail of mails.filter((m) => m.to.length)) {
    let how = "failed";
    try {
      how = await deliver(mail);
    } catch (err) {
      console.error("mail", err.message);
    }
    ws.mail.unshift({ at: now(), to: mail.to, subject: mail.subject, how });
  }
  ws.mail.length = Math.min(ws.mail.length, 50);
  ws.activity.length = Math.min(ws.activity.length, 300);
  await store.saveWs(ws);
  return { ...(await view(user, ws)), ...extra };
}
const log = (ws, user, projectId, text) => ws.activity.unshift({ at: now(), by: user.id, projectId, text });
const find = (list, itemId, message) => {
  const item = list.find((x) => x.id === itemId);
  if (!item) throw bad(404, message);
  return item;
};
const mustOwn = (ws, user) => {
  if (ws.members.find((m) => m.id === user.id)?.role !== "owner") throw bad(403, "Only the workspace owner can do this.");
};

export const ACTIONS = {
  "POST signup": async ({ body, ip }) => {
    limit(`signup ${ip}`, 10, 60, "Too many new accounts from here. Please try again later.");
    const name = str(body.name, 100);
    const email = str(body.email).toLowerCase();
    const password = String(body.password ?? "");
    if (!name) throw bad(400, "Please type your name.");
    if (!EMAIL.test(email)) throw bad(400, "Please type a real email address.");
    if (password.length < 8 || password.length > 200) throw bad(400, "Your password needs at least 8 characters.");
    if (await store.findByEmail(email)) throw bad(400, "There is already an account with this email. Log in instead.");
    let ws;
    if (body.code) {
      ws = await store.wsFromCode(String(body.code));
      if (!ws) throw bad(400, "This invite link doesn't work any more. Ask for a new one.");
    } else {
      const org = str(body.org, 100);
      if (!org) throw bad(400, "Please type the name of your organisation or team.");
      ws = await store.createWs(org);
    }
    const user = await store.createUser({ email, password, name, wsId: ws.id });
    ws.members.push({ id: user.id, name, email, role: ws.members.length ? "member" : "owner" });
    log(ws, user, "", ws.members.length > 1 ? "joined the team" : "created the workspace");
    await store.saveWs(ws);
    return { ...(await view(user, ws)), session: await store.createSession(user.id) };
  },

  "POST login": async ({ body, ip }) => {
    limit(`login ${ip}`, 10, 15, "Too many tries. Please wait 15 minutes.");
    const user = await store.findByEmail(body.email);
    if (!user || !store.checkPassword(user, String(body.password ?? ""))) throw bad(400, "The email or password is not right.");
    return { ...(await view(user)), session: await store.createSession(user.id) };
  },

  "POST logout": async ({ token }) => {
    await store.endSession(token);
    return { me: null, session: "" }; // me: null tells the page to show the log-in screen
  },

  "GET state": async ({ user }) => (user ? view(user) : { me: null }),

  // The name of the team behind an invite link, for the sign-up page.
  "POST invite": async ({ body, ip }) => {
    limit(`invite ${ip}`, 30, 15, "Too many tries. Please wait a little.");
    const ws = await store.wsFromCode(String(body.code ?? ""));
    return { org: ws?.name ?? null };
  },

  "POST project": ({ body, user }) =>
    change(user, (ws) => {
      const name = str(body.name, 120);
      if (!name) throw bad(400, "Give the project a name.");
      const start = date(body.start);
      const end = date(body.end);
      if (start && end && end < start) throw bad(400, "The end date is before the start date.");
      let p = ws.projects.find((x) => x.id === body.id && !x.trashedAt);
      if (body.id && !p) throw bad(404, "That project is gone. Look in the bin.");
      const was = p?.status;
      if (!p) {
        if (ws.projects.length >= 200) throw bad(400, "This workspace has reached 200 projects.");
        p = { id: id(), created: now(), by: user.id, notify: [user.email] };
        ws.projects.push(p);
      }
      Object.assign(p, { name, description: str(body.description, 1000), status: PROJECT_STATUS[body.status] ? body.status : (was ?? "planning"), start, end, donor: str(body.donor, 120), budget: num(body.budget), spent: num(body.spent) });
      if (body.notify !== undefined) p.notify = emails(body.notify);
      if (!was) log(ws, user, p.id, `created the project "${name}"`);
      // A new project made from a template gets that template's tasks and indicators.
      const tpl = !was && TEMPLATES.find((t) => t.key === body.template);
      if (tpl) {
        const base = start || ymd();
        for (const [title, days] of tpl.tasks) ws.tasks.push({ id: id(), created: now(), by: user.id, startedAt: null, doneAt: null, projectId: p.id, title, notes: "", due: addDays(base, days), assigneeId: "", status: "todo" });
        for (const [iname, unit, target] of tpl.indicators) ws.indicators.push({ id: id(), created: now(), entries: [], projectId: p.id, name: iname, unit, target });
      }
      else if (was !== p.status) log(ws, user, p.id, `moved "${name}" to ${PROJECT_STATUS[p.status]}`);
      return { id: p.id };
    }),

  "POST task": ({ body, user }) =>
    change(user, (ws, mails) => {
      const project = find(ws.projects, body.projectId, "Choose a project for this task.");
      const title = str(body.title, 200);
      if (!title) throw bad(400, "Give the task a name.");
      let t = ws.tasks.find((x) => x.id === body.id);
      const before = t ? { ...t } : { status: "todo", assigneeId: "" };
      if (!t) {
        if (ws.tasks.length >= 5000) throw bad(400, "This workspace has reached 5,000 tasks.");
        t = { id: id(), created: now(), by: user.id, startedAt: null, doneAt: null };
        ws.tasks.push(t);
        log(ws, user, project.id, `added the task "${title}"`);
      }
      Object.assign(t, { projectId: project.id, title, notes: str(body.notes, 2000), due: date(body.due), assigneeId: ws.members.some((m) => m.id === body.assigneeId) ? body.assigneeId : "", status: TASK_STATUS[body.status] ? body.status : before.status });
      if (t.status !== before.status) {
        if (t.status === "doing") {
          t.startedAt ??= now();
          t.doneAt = null;
          log(ws, user, project.id, `started "${title}"`);
          mails.push(taskMail("started", { ws, project, task: t, user, to: project.notify ?? [] }));
        } else if (t.status === "done") {
          t.startedAt ??= now();
          t.doneAt = now();
          log(ws, user, project.id, `finished "${title}"`);
          mails.push(taskMail("finished", { ws, project, task: t, user, to: project.notify ?? [] }));
        } else {
          t.startedAt = t.doneAt = null;
          log(ws, user, project.id, `moved "${title}" back to To do`);
        }
      }
      const who = ws.members.find((m) => m.id === t.assigneeId);
      if (who && t.assigneeId !== before.assigneeId && t.assigneeId !== user.id && !who.noAssignMail) {
        mails.push(taskMail("assigned", { ws, project, task: t, user, to: [who.email] }));
      }
    }),

  "POST indicator": ({ body, user }) =>
    change(user, (ws) => {
      const project = find(ws.projects, body.projectId, "Choose a project for this indicator.");
      const name = str(body.name, 160);
      if (!name) throw bad(400, "Give the indicator a name, for example: People trained.");
      let ind = ws.indicators.find((x) => x.id === body.id);
      if (!ind) {
        if (ws.indicators.length >= 1000) throw bad(400, "This workspace has reached 1,000 indicators.");
        ind = { id: id(), created: now(), entries: [] };
        ws.indicators.push(ind);
        log(ws, user, project.id, `added the indicator "${name}"`);
      }
      Object.assign(ind, { projectId: project.id, name, unit: str(body.unit, 40), target: num(body.target) });
    }),

  // One number recorded for an indicator ("120 people trained on 3 Nov").
  "POST entry": ({ body, user }) =>
    change(user, (ws) => {
      const ind = find(ws.indicators, body.indicatorId, "That indicator is gone.");
      if (body.value === "" || !Number.isFinite(Number(body.value))) throw bad(400, "Type a number.");
      if (ind.entries.length >= 2000) throw bad(400, "This indicator has too many entries.");
      const entry = { id: id(), date: date(body.date) || ymd(), value: Number(body.value), note: str(body.note, 300), by: user.id };
      ind.entries.push(entry);
      ind.entries.sort((a, b) => a.date.localeCompare(b.date));
      log(ws, user, ind.projectId, `recorded ${entry.value} ${ind.unit} for "${ind.name}"`.replace("  ", " "));
    }),

  "POST remove": ({ body, user }) =>
    change(user, (ws) => {
      if (body.type === "project") {
        // Not erased: it goes to the bin with its tasks and numbers, and can be restored.
        const p = find(ws.projects.filter((x) => !x.trashedAt), body.id, "That project is already in the bin.");
        p.trashedAt = now();
        p.trashedBy = user.id;
        log(ws, user, "", `moved the project "${p.name}" to the bin`);
      } else if (body.type === "task") {
        const t = find(ws.tasks, body.id, "That task is already gone.");
        ws.tasks = ws.tasks.filter((x) => x !== t);
        log(ws, user, t.projectId, `deleted the task "${t.title}"`);
      } else if (body.type === "indicator") {
        const ind = find(ws.indicators, body.id, "That indicator is already gone.");
        ws.indicators = ws.indicators.filter((x) => x !== ind);
        log(ws, user, ind.projectId, `deleted the indicator "${ind.name}"`);
      } else if (body.type === "entry") {
        const ind = find(ws.indicators, body.indicatorId, "That indicator is gone.");
        ind.entries = ind.entries.filter((e) => e.id !== body.id);
      } else throw bad(400, "Bad request.");
    }),

  "POST restore": ({ body, user }) =>
    change(user, (ws) => {
      const p = find(ws.projects.filter((x) => x.trashedAt), body.id, "That project is not in the bin any more.");
      delete p.trashedAt;
      delete p.trashedBy;
      log(ws, user, p.id, `restored the project "${p.name}" from the bin`);
    }),

  // Delete a project in the bin for good, before its 30 days are over.
  "POST erase": ({ body, user }) =>
    change(user, (ws) => {
      const p = find(ws.projects.filter((x) => x.trashedAt), body.id, "That project is not in the bin any more.");
      erase(ws, p);
      log(ws, user, "", `deleted the project "${p.name}" for good`);
    }),

  "POST workspace": ({ body, user }) =>
    change(user, (ws) => {
      mustOwn(ws, user);
      if (body.name !== undefined) {
        const name = str(body.name, 100);
        if (!name) throw bad(400, "Type a name.");
        ws.name = name;
      }
      if (body.logo !== undefined) {
        // The company logo: a small picture made by the Settings page, or "" to go back to the URURI mark.
        if (body.logo !== "" && !(typeof body.logo === "string" && body.logo.length <= 80_000 && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(body.logo))) throw bad(400, "That picture can't be used. Please try another one.");
        ws.logo = body.logo;
      }
    }),

  // Your own name, picture and email choices. Every field is optional; only what is sent changes.
  "POST profile": async ({ body, user }) => {
    if (!user) throw bad(401, "Please log in first.");
    if (body.name !== undefined) {
      const name = str(body.name, 100);
      if (!name) throw bad(400, "Please type your name.");
      user.name = name;
    }
    if (body.avatar !== undefined) {
      // Only a small picture made by the Settings page is accepted (never an SVG or a web address).
      if (body.avatar !== "" && !(typeof body.avatar === "string" && body.avatar.length <= 80_000 && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(body.avatar))) throw bad(400, "That picture can't be used. Please try another one.");
      user.avatar = body.avatar;
    }
    if (body.mailAssigned !== undefined) user.mailAssigned = Boolean(body.mailAssigned);
    await store.saveUser(user);
    return change(user, (ws) => {
      const m = ws.members.find((x) => x.id === user.id);
      Object.assign(m, { name: user.name, avatar: user.avatar ?? "", noAssignMail: user.mailAssigned === false });
    });
  },

  // Change your email or password. Both need your current password.
  "POST account": async ({ body, user, ip }) => {
    if (!user) throw bad(401, "Please log in first.");
    limit(`account ${ip}`, 10, 15, "Too many tries. Please wait 15 minutes.");
    if (!store.checkPassword(user, String(body.current ?? ""))) throw bad(400, "Your current password is not right.");
    const email = str(body.email).toLowerCase();
    const next = String(body.next ?? "");
    if (!EMAIL.test(email)) throw bad(400, "Please type a real email address.");
    if (next && (next.length < 8 || next.length > 200)) throw bad(400, "Your new password needs at least 8 characters.");
    const old = user.email;
    if (email !== old) {
      if (await store.findByEmail(email)) throw bad(400, "Another account already uses this email.");
      await store.changeEmail(user, email);
    }
    if (next) store.setPassword(user, next);
    await store.saveUser(user);
    return change(user, (ws) => {
      ws.members.find((x) => x.id === user.id).email = user.email;
      // Projects that emailed the old address now email the new one.
      for (const p of ws.projects) p.notify = (p.notify ?? []).map((e) => (e === old ? user.email : e));
    });
  },

  // Delete your own account. Your tasks stay in the workspace without a person.
  "POST deleteaccount": async ({ body, user, token, ip }) => {
    if (!user) throw bad(401, "Please log in first.");
    limit(`account ${ip}`, 10, 15, "Too many tries. Please wait 15 minutes.");
    if (!store.checkPassword(user, String(body.password ?? ""))) throw bad(400, "Your password is not right.");
    const ws = await store.getWs(user.wsId);
    const me = ws?.members.find((m) => m.id === user.id);
    if (ws && me) {
      if (ws.members.length === 1) await store.deleteWs(ws); // the last person takes the workspace with them
      else if (me.role === "owner") throw bad(400, "You are the owner of this workspace. Remove the other people on the Team page first, or write to info@ururi.com to pass the workspace to someone else.");
      else {
        ws.members = ws.members.filter((m) => m !== me);
        for (const t of ws.tasks) if (t.assigneeId === user.id) t.assigneeId = "";
        ws.activity.unshift({ at: now(), by: "", projectId: "", text: `${user.name} left the team` });
        await store.saveWs(ws);
      }
    }
    await store.deleteUser(user.id);
    await store.endSession(token);
    return { me: null, session: "" };
  },

  "POST removemember": async ({ body, user }) => {
    const out = await change(user, (ws) => {
      mustOwn(ws, user);
      if (body.id === user.id) throw bad(400, "You can't remove yourself.");
      const m = find(ws.members, body.id, "That person is already gone.");
      ws.members = ws.members.filter((x) => x !== m);
      for (const t of ws.tasks) if (t.assigneeId === m.id) t.assigneeId = "";
      log(ws, user, "", `removed ${m.name} from the team`);
    });
    await store.deleteUser(body.id);
    return out;
  },

  // Email a report. The same report the Reports page shows.
  "POST report": ({ body, user }) =>
    change(user, (ws, mails) => {
      limit(`report ${user.id}`, 20, 60, "That's a lot of reports. Please try again in an hour.");
      const to = emails(body.to);
      if (!to.length) throw bad(400, "Type at least one email address.");
      const opts = { projectId: str(body.projectId), from: date(body.from), to: date(body.to_date) };
      const project = ws.projects.find((p) => p.id === opts.projectId);
      const subject = `Progress report: ${project?.name ?? ws.name}${opts.from || opts.to ? ` (${niceDate(opts.from) || "start"} to ${niceDate(opts.to) || "today"})` : ""}`;
      mails.push({ to, subject, html: reportHtml(live(ws), opts), text: `${subject}\nOpen this email in a program that shows formatted email to read the report.` });
      log(ws, user, project?.id ?? "", `emailed a report to ${to.join(", ")}`);
    }),
};

// ---------- Calendar feed ----------
// A normal calendar file (.ics). Phones and computers can subscribe to its address and will
// show every open task with a due date, with a reminder the day before at 9:00.
const icsText = (s) => String(s ?? "").replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/([,;])/g, "\\$1");
const icsDay = (d) => d.replaceAll("-", "");
export async function calendar(token, everyone) {
  const user = await store.userFromCalToken(token);
  const stored = user && (await store.getWs(user.wsId));
  const ws = stored && live(stored);
  if (!ws?.members.some((m) => m.id === user.id)) return null;
  const stamp = `${now().replace(/[-:]/g, "").slice(0, 15)}Z`;
  const event = (uid, day, summary, description, alarm) => [
    "BEGIN:VEVENT",
    `UID:${uid}@ururi`,
    `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${icsDay(day)}`,
    `DTEND;VALUE=DATE:${icsDay(addDays(day, 1))}`,
    `SUMMARY:${icsText(summary)}`,
    `DESCRIPTION:${icsText(description)}`,
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    `DESCRIPTION:${icsText(alarm)}`,
    "TRIGGER:-PT15H",
    "END:VALARM",
    "END:VEVENT",
  ];
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//URURI//EN", "CALSCALE:GREGORIAN", `X-WR-CALNAME:URURI – ${icsText(ws.name)}`, "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H"];
  const pname = (pid) => ws.projects.find((p) => p.id === pid)?.name ?? "";
  for (const t of ws.tasks) {
    if (!t.due || t.status === "done" || (!everyone && t.assigneeId !== user.id)) continue;
    lines.push(...event(t.id, t.due, t.title, `Project: ${pname(t.projectId)}${t.notes ? `\n${t.notes}` : ""}`, `Due tomorrow: ${t.title}`));
  }
  for (const p of ws.projects) {
    if (p.end && ["planning", "active", "on_hold"].includes(p.status)) lines.push(...event(`end-${p.id}`, p.end, `Project ends: ${p.name}`, PROJECT_STATUS[p.status], `Tomorrow is the end date of ${p.name}`));
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n");
}
