// Emails URURI sends: a task was started or finished, a task was given to you, and reports.
// Until RESEND_API_KEY and MAIL_FROM are set (see .env.example), nothing leaves this computer:
// each email is saved as a file in data/outbox/ that you can open and look at.
import "./env.js";
import fs from "node:fs";
import path from "node:path";
import { dataDir } from "./kv.js";
import { esc, niceDate, tasksOf, memberName } from "../public/shared.js";

export const APP_URL = (process.env.APP_URL ?? "http://localhost:3300").replace(/\/$/, "");
export const mailConnected = () => Boolean(process.env.RESEND_API_KEY && process.env.MAIL_FROM);

const wrap = (inner) => `<div style="font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;max-width:600px;margin:0 auto;color:#1d2939;font-size:15px;line-height:1.5">${inner}<p style="color:#98a2b3;font-size:12px;margin-top:24px">Sent by URURI because you follow this project.</p></div>`;
const button = (href, label) => `<p style="margin:20px 0"><a href="${esc(href)}" style="background:#2563eb;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:600">${esc(label)}</a></p>`;

// kind: "started", "finished" or "assigned"
export function taskMail(kind, { ws, project, task, user, to }) {
  const ts = tasksOf(ws, project.id);
  const done = ts.filter((t) => t.status === "done").length;
  const link = `${APP_URL}/#/project/${project.id}`;
  const subject = { started: `Started: ${task.title} (${project.name})`, finished: `Finished: ${task.title} (${project.name})`, assigned: `New task for you: ${task.title} (${project.name})` }[kind];
  const first = { started: `<b>${esc(user.name)}</b> started this task:`, finished: `<b>${esc(user.name)}</b> finished this task:`, assigned: `<b>${esc(user.name)}</b> gave you this task:` }[kind];
  const lines = [`Project: ${project.name}`, `Who: ${memberName(ws, task.assigneeId)}`, task.due ? `Due: ${niceDate(task.due)}` : "", `Project progress: ${done} of ${ts.length} tasks done`].filter(Boolean);
  return {
    to,
    subject,
    html: wrap(`<p>${first}</p><p style="font-size:18px;font-weight:700;margin:6px 0">${esc(task.title)}</p><p style="color:#475467">${lines.map(esc).join("<br>")}</p>${button(link, "Open the project")}`),
    text: `${user.name} ${kind === "assigned" ? "gave you" : kind} this task: ${task.title}\n${lines.join("\n")}\n${link}`,
  };
}

// Deliver one email. Returns "sent", or "saved" when no email service is connected.
export async function deliver(mail) {
  if (mailConnected()) {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: process.env.MAIL_FROM, to: mail.to, subject: mail.subject, html: mail.html, text: mail.text }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Email service answered ${res.status}`);
    return "sent";
  }
  const dir = path.join(dataDir, "outbox");
  fs.mkdirSync(dir, { recursive: true });
  const name = `${new Date().toISOString().replace(/[:.]/g, "-")}-${mail.subject.replace(/[^a-z0-9]+/gi, "_").slice(0, 50)}.html`;
  fs.writeFileSync(path.join(dir, name), `<!-- To: ${mail.to.join(", ")} | Subject: ${mail.subject} -->\n<title>${esc(mail.subject)}</title>\n${mail.html}`);
  return "saved";
}
