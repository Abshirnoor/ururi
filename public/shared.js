// The thinking part of URURI: progress, what needs attention, and the report.
// Used by the pages in the browser AND by the server (for emailed reports), so both always agree.

// There is no "Cancelled" status: a project that is cancelled or deleted goes to the bin for 30 days.
export const PROJECT_STATUS = { planning: "Planning", active: "Active", on_hold: "On hold", completed: "Completed" };
export const BIN_DAYS = 30;
export const TASK_STATUS = { todo: "To do", doing: "In progress", done: "Done" };

export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const pad = (n) => String(n).padStart(2, "0");
export const ymd = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const addDays = (day, n) => {
  const d = new Date(`${day}T12:00:00`);
  d.setDate(d.getDate() + n);
  return ymd(d);
};
export const niceDate = (s) => (s ? new Date(`${String(s).slice(0, 10)}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");
export const fmt = (n) => Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 1 });
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

export const tasksOf = (ws, pid) => ws.tasks.filter((t) => t.projectId === pid);
export const indicatorsOf = (ws, pid) => ws.indicators.filter((i) => i.projectId === pid);
export const memberName = (ws, id) => ws.members.find((m) => m.id === id)?.name ?? "Nobody";
export const overdue = (t, day = ymd()) => t.status !== "done" && Boolean(t.due) && t.due < day;

// Progress of a project = share of its tasks that are done.
export function progress(ws, p) {
  const ts = tasksOf(ws, p.id);
  if (!ts.length) return p.status === "completed" ? 100 : 0;
  return Math.round((100 * ts.filter((t) => t.status === "done").length) / ts.length);
}

// An indicator's total = every number recorded for it, added up.
export const total = (ind, from = "", to = "9999") => ind.entries.filter((e) => e.date >= from && e.date <= to).reduce((s, e) => s + Number(e.value || 0), 0);
export const reached = (ind) => (ind.target > 0 ? Math.min(100, Math.round((100 * total(ind)) / ind.target)) : 0);

// How much of the project's time is gone, 0 to 1 (null when it has no dates).
export function timePassed(p, day = ymd()) {
  if (!p.start || !p.end || p.end <= p.start) return null;
  const [a, b, n] = [p.start, p.end, day].map((d) => Date.parse(d));
  return Math.max(0, Math.min(1, (n - a) / (b - a)));
}

// Plain sentences about what needs attention. level: bad, warn or good.
export function insights(ws, pid) {
  const day = ymd();
  const out = [];
  for (const p of ws.projects) {
    if (pid && p.id !== pid) continue;
    const add = (level, text) => out.push({ level, pid: p.id, text: `${p.name}: ${text}` });
    const active = p.status === "active";
    const ts = tasksOf(ws, p.id);
    const late = ts.filter((t) => overdue(t, day));
    if ((active || p.status === "planning") && late.length) {
      const oldest = late.map((t) => t.due).sort()[0];
      add("bad", `${plural(late.length, "task")} overdue (the oldest was due ${niceDate(oldest)}).`);
    }
    if (active && p.end && p.end < day) add("bad", `the end date (${niceDate(p.end)}) has passed but it is still marked Active.`);
    const done = progress(ws, p);
    if (p.budget > 0) {
      const used = Math.round((100 * p.spent) / p.budget);
      if (p.spent > p.budget) add("bad", `spending (${fmt(p.spent)}) is over the budget (${fmt(p.budget)}).`);
      else if (active && used > done + 25) add("warn", `${used}% of the budget is spent but only ${done}% of the tasks are done.`);
    }
    if (!active) continue;
    const passed = timePassed(p, day);
    for (const ind of indicatorsOf(ws, p.id)) {
      const r = reached(ind);
      if (r >= 100) add("good", `"${ind.name}" reached its target (${fmt(total(ind))} of ${fmt(ind.target)} ${ind.unit}).`);
      else if (passed != null && r < passed * 100 - 15) add("warn", `"${ind.name}" is at ${r}% of its target with ${Math.round(passed * 100)}% of the time gone.`);
    }
    const last = ws.activity.find((a) => a.projectId === p.id)?.at ?? p.created;
    const quiet = Math.floor((Date.now() - Date.parse(last)) / 86_400_000);
    if (quiet >= 14) add("warn", `nothing has been updated for ${quiet} days.`);
    const soon = ts.filter((t) => t.status !== "done" && t.due && t.due >= day && t.due <= addDays(day, 7));
    if (soon.length) add("info", `${plural(soon.length, "task")} due in the next 7 days.`);
  }
  const order = { bad: 0, warn: 1, info: 2, good: 3 };
  return out.sort((a, b) => order[a.level] - order[b.level]);
}

// Tasks finished per week for the last `weeks` weeks (weeks start on Monday).
export function weeklyDone(ws, weeks = 8, pid) {
  const now = new Date();
  const monday = addDays(ymd(now), -((now.getDay() + 6) % 7));
  const out = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const start = addDays(monday, -7 * i);
    const end = addDays(start, 6);
    const count = ws.tasks.filter((t) => (!pid || t.projectId === pid) && t.doneAt && ymd(new Date(t.doneAt)) >= start && ymd(new Date(t.doneAt)) <= end).length;
    out.push({ start, count });
  }
  return out;
}

// ---------- The report ----------
// One piece of HTML with its own styles, so it looks the same on the page, on paper and in an email.
const COLORS = { bad: "#b42318", warn: "#b54708", info: "#475467", good: "#16794c" };
const MARK = { bad: "Needs action", warn: "Watch", info: "Coming up", good: "Good news" };
const TH = 'style="text-align:left;padding:8px 10px;border-bottom:2px solid #d0d5dd;font-size:13px;color:#475467"';
const TD = 'style="padding:8px 10px;border-bottom:1px solid #eaecf0;font-size:14px;vertical-align:top"';
const H2 = 'style="font-size:17px;margin:28px 0 8px;color:#101828"';
const table = (heads, rows) =>
  rows.length
    ? `<table style="width:100%;border-collapse:collapse"><tr>${heads.map((h) => `<th ${TH}>${esc(h)}</th>`).join("")}</tr>${rows.map((r) => `<tr>${r.map((c) => `<td ${TD}>${esc(c)}</td>`).join("")}</tr>`).join("")}</table>`
    : `<p style="color:#667085;font-size:14px;margin:4px 0">Nothing to show.</p>`;
const bar = (pct) => `<span style="white-space:nowrap"><div style="background:#eaecf0;border-radius:4px;height:8px;width:120px;display:inline-block;vertical-align:middle"><div style="background:#2563eb;border-radius:4px;height:8px;width:${Math.max(0, Math.min(100, pct))}%"></div></div> ${pct}%</span>`;

export function reportHtml(ws, { projectId = "", from = "", to = "" } = {}) {
  const day = ymd();
  const lo = from || "0000";
  const hi = to || "9999";
  const one = ws.projects.find((p) => p.id === projectId);
  const projects = one ? [one] : ws.projects;
  const ids = new Set(projects.map((p) => p.id));
  const tasks = ws.tasks.filter((t) => ids.has(t.projectId));
  const pname = (id) => ws.projects.find((p) => p.id === id)?.name ?? "";
  const inPeriod = (iso) => Boolean(iso) && ymd(new Date(iso)) >= lo && ymd(new Date(iso)) <= hi;
  const finished = tasks.filter((t) => t.status === "done" && inPeriod(t.doneAt));
  const started = tasks.filter((t) => inPeriod(t.startedAt));
  const doing = tasks.filter((t) => t.status === "doing");
  const late = tasks.filter((t) => overdue(t, day));
  const open = tasks.filter((t) => t.status !== "done");
  const period = from || to ? `${from ? niceDate(from) : "the start"} to ${to ? niceDate(to) : "today"}` : "All time";
  const points = insights(ws, one?.id).filter((i) => ids.has(i.pid));
  const stat = (n, label) => `<td style="padding:12px 14px;border:1px solid #eaecf0;width:25%"><div style="font-size:24px;font-weight:700;color:#101828">${n}</div><div style="font-size:13px;color:#475467">${label}</div></td>`;
  const withProject = (row, t) => (one ? row : [pname(t.projectId), ...row]);
  const heads = (h) => (one ? h : ["Project", ...h]);

  let html = `<div style="font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;color:#1d2939;max-width:760px;margin:0 auto;line-height:1.45">
${ws.logo ? `<img src="${esc(ws.logo)}" alt="" style="height:48px;max-width:180px;object-fit:contain;display:block;margin-bottom:10px">` : ""}<div style="font-size:13px;color:#667085;letter-spacing:.06em">${esc(ws.name.toUpperCase())} · PROGRESS REPORT</div>
<h1 style="font-size:26px;margin:4px 0 2px;color:#101828">${esc(one ? one.name : "All projects")}</h1>
<div style="font-size:14px;color:#475467">Period: ${esc(period)} · Written on ${esc(niceDate(day))}</div>`;

  if (one) {
    const facts = [
      ["Status", PROJECT_STATUS[one.status]],
      ["Dates", one.start || one.end ? `${niceDate(one.start) || "?"} to ${niceDate(one.end) || "?"}` : ""],
      ["Donor", one.donor],
      ["Budget", one.budget > 0 ? `${fmt(one.spent)} spent of ${fmt(one.budget)} (${Math.round((100 * one.spent) / one.budget)}%)` : ""],
    ].filter(([, v]) => v);
    if (one.description) html += `<p style="font-size:15px;margin:14px 0 6px">${esc(one.description)}</p>`;
    html += `<p style="font-size:14px;margin:6px 0;color:#344054">${facts.map(([k, v]) => `<b>${k}:</b> ${esc(v)}`).join(" &nbsp;·&nbsp; ")}</p>
<p style="font-size:14px;margin:6px 0"><b>Progress:</b> ${bar(progress(ws, one))} of tasks done</p>`;
  }

  html += `<table style="width:100%;border-collapse:collapse;margin-top:18px"><tr>${stat(finished.length, "tasks finished in this period")}${stat(started.length, "tasks started in this period")}${stat(open.length, "tasks still open")}${stat(late.length, "tasks overdue")}</tr></table>`;

  html += `<h2 ${H2}>Key points</h2>`;
  html += points.length
    ? `<ul style="margin:0;padding-left:20px">${points.map((i) => `<li style="font-size:14px;margin:5px 0"><b style="color:${COLORS[i.level]}">${MARK[i.level]}:</b> ${esc(i.text)}</li>`).join("")}</ul>`
    : `<p style="font-size:14px;margin:4px 0">Everything is on track. Nothing is overdue or behind.</p>`;

  if (!one) {
    html += `<h2 ${H2}>Projects</h2><table style="width:100%;border-collapse:collapse"><tr>${["Project", "Status", "Progress", "Tasks done", "Overdue", "Budget used"].map((h) => `<th ${TH}>${h}</th>`).join("")}</tr>${projects
      .map((p) => {
        const ts = tasksOf(ws, p.id);
        return `<tr><td ${TD}><b>${esc(p.name)}</b></td><td ${TD}>${PROJECT_STATUS[p.status]}</td><td ${TD}>${bar(progress(ws, p))}</td><td ${TD}>${ts.filter((t) => t.status === "done").length} of ${ts.length}</td><td ${TD}>${ts.filter((t) => overdue(t, day)).length}</td><td ${TD}>${p.budget > 0 ? `${Math.round((100 * p.spent) / p.budget)}%` : "–"}</td></tr>`;
      })
      .join("")}</table>`;
  }

  const inds = ws.indicators.filter((i) => ids.has(i.projectId));
  html += `<h2 ${H2}>Results (indicators)</h2>`;
  html += inds.length
    ? `<table style="width:100%;border-collapse:collapse"><tr>${heads(["Indicator", "Added in this period", "Total so far", "Target", "Reached"]).map((h) => `<th ${TH}>${h}</th>`).join("")}</tr>${inds
        .map((i) => `<tr>${one ? "" : `<td ${TD}>${esc(pname(i.projectId))}</td>`}<td ${TD}><b>${esc(i.name)}</b></td><td ${TD}>${fmt(total(i, lo, hi))} ${esc(i.unit)}</td><td ${TD}>${fmt(total(i))}</td><td ${TD}>${fmt(i.target)}</td><td ${TD}>${bar(reached(i))}</td></tr>`)
        .join("")}</table>`
    : `<p style="color:#667085;font-size:14px;margin:4px 0">No indicators yet.</p>`;

  const byDate = (key) => (a, b) => String(a[key]).localeCompare(String(b[key]));
  html += `<h2 ${H2}>Finished in this period</h2>${table(heads(["Task", "Done by", "Finished"]), finished.sort(byDate("doneAt")).map((t) => withProject([t.title, memberName(ws, t.assigneeId), niceDate(ymd(new Date(t.doneAt)))], t)))}`;
  html += `<h2 ${H2}>In progress now</h2>${table(heads(["Task", "Who", "Due"]), doing.sort(byDate("due")).map((t) => withProject([t.title, memberName(ws, t.assigneeId), niceDate(t.due) || "No date"], t)))}`;
  if (late.length) html += `<h2 ${H2}>Overdue</h2>${table(heads(["Task", "Who", "Was due"]), late.sort(byDate("due")).map((t) => withProject([t.title, memberName(ws, t.assigneeId), niceDate(t.due)], t)))}`;
  return `${html}<p style="font-size:12px;color:#98a2b3;margin-top:28px">Made with URURI</p></div>`;
}

// ---------- Project templates ----------
// A ready-made start for a new project: its first tasks and the things to count.
// tasks: [name, days after the project's start date]. indicators: [name, counted in, target].
export const TEMPLATES = [
  {
    key: "water",
    name: "Water and sanitation",
    description: "Repair or build water points and train the community to look after them.",
    tasks: [["Survey the sites", 7], ["Agree the plan with community leaders", 14], ["Choose and sign the contractor", 21], ["Build or repair the water points", 60], ["Train the water committees", 70], ["Test the water quality", 75], ["Hand over to the community", 85]],
    indicators: [["Water points working", "water points", 10], ["People with clean water", "people", 5000]],
  },
  {
    key: "training",
    name: "Training programme",
    description: "Plan, run and follow up a course for a group of people.",
    tasks: [["Write the training plan", 7], ["Find trainers and a venue", 14], ["Register participants", 21], ["Run the training", 35], ["Collect feedback forms", 37], ["Follow up with participants", 65]],
    indicators: [["People trained", "people", 100], ["Training days held", "days", 5]],
  },
  {
    key: "health",
    name: "Health outreach",
    description: "Bring basic health services to villages that are far from a clinic.",
    tasks: [["Agree the route with the health office", 7], ["Hire the team", 14], ["Buy medicine and supplies", 21], ["First round of village visits", 35], ["Review the first round", 42], ["Second round of village visits", 60]],
    indicators: [["Patients treated", "patients", 2000], ["Villages visited", "villages", 20]],
  },
  {
    key: "distribution",
    name: "Food or cash distribution",
    description: "Register families, give out the support, and check it arrived.",
    tasks: [["Agree who qualifies", 5], ["Register the families", 14], ["Check the list", 18], ["Buy and store the items", 25], ["Distribution days", 32], ["Follow-up visits", 46]],
    indicators: [["Families reached", "families", 500]],
  },
  {
    key: "grant",
    name: "Grant application",
    description: "Prepare and send a proposal to a donor on time.",
    tasks: [["Read the donor's rules", 2], ["Write the concept note", 7], ["Prepare the budget", 12], ["Write the full proposal", 20], ["Internal review", 24], ["Send the application", 28]],
    indicators: [],
  },
  {
    key: "event",
    name: "Event or workshop",
    description: "Organise a meeting, workshop or community day from start to finish.",
    tasks: [["Set the date and the programme", 3], ["Book the venue", 7], ["Invite the guests", 10], ["Arrange food and transport", 17], ["Hold the event", 21], ["Send the summary to everyone", 25]],
    indicators: [["People who came", "people", 80]],
  },
];
