// All the pages of URURI. The server sends the whole workspace after every action (kept in S);
// each page below turns it into HTML. The numbers and the report come from shared.js.
import { PROJECT_STATUS, TASK_STATUS, esc, ymd, addDays, niceDate, fmt, tasksOf, indicatorsOf, memberName, overdue, progress, total, reached, insights, weeklyDone, reportHtml, TEMPLATES, BIN_DAYS } from "./shared.js";

let S = null; // { me, ws, calPath, mailOn } once logged in
const today = ymd();
const ui = { view: "kanban", who: "me", show: "open", month: today.slice(0, 7), calAll: "", report: { projectId: "", from: addDays(today, -30), to: today }, auth: "login", joinOrg: null, slim: false, tour: null, pop: null, seen: "", theme: "light" };
let entering = true; // true when a new page is opened, so it fades in once
try {
  ui.slim = localStorage.getItem("ururi-slim") === "1";
  ui.seen = localStorage.getItem("ururi-seen") ?? "";
  ui.theme = localStorage.getItem("ururi-theme") === "dark" ? "dark" : "light";
} catch {}
document.documentElement.dataset.theme = ui.theme;
const joinCode = new URLSearchParams(location.search).get("join") ?? "";

const $ = (sel, el = document) => el.querySelector(sel);
const app = $("#app");
const dialog = $("#dialog");

async function api(name, body) {
  const res = await fetch(`/api/${name}`, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const out = await res.json().catch(() => ({ error: "The server did not answer. Please try again." }));
  if (res.status === 401) {
    S = null;
    render();
  }
  if (!res.ok) throw new Error(out.error ?? "Something went wrong.");
  if (out.me !== undefined) S = out.me ? out : null;
  return out;
}

let toastTimer;
function toast(text) {
  const el = $("#toast");
  el.textContent = text;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 4000);
}
// Run an action, then draw the page again; show a problem as a small message.
const run = (promise) => promise.then(render).catch((err) => toast(err.message));

// ---------- Small pieces ----------
const badge = (kind, label) => `<span class="badge ${kind}">${esc(label)}</span>`;
const bar = (pct) => `<div class="barrow"><div class="bar"><i style="width:${pct}%"></i></div><b>${pct}%</b></div>`;
const when = (iso) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const project = (id) => S.ws.projects.find((p) => p.id === id);
const dueText = (t) => (t.due ? `<span class="${overdue(t) ? "late" : ""}">${overdue(t) ? "Was due" : "Due"} ${esc(niceDate(t.due))}</span>` : `<span class="muted">No date</span>`);
// A person's picture, or their initials on blue when they have none.
function avatar(m, size = 28) {
  const style = `width:${size}px;height:${size}px;font-size:${Math.round(size * 0.4)}px`;
  if (m?.avatar) return `<img class="av" src="${esc(m.avatar)}" style="${style}" alt="">`;
  const initials = String(m?.name ?? "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  return `<span class="av" style="${style}" aria-hidden="true">${esc(initials)}</span>`;
}
const member = (id) => S.ws.members.find((m) => m.id === id);
const LEVEL = { bad: "Needs action", warn: "Watch", info: "Coming up", good: "Good news" };

function insightList(list) {
  if (!list.length) return `<p class="muted">Everything is on track. Nothing is overdue or behind.</p>`;
  return `<ul class="list">${list.map((i) => `<li>${badge(i.level, LEVEL[i.level])}<a class="grow" href="#/project/${i.pid}">${esc(i.text)}</a></li>`).join("")}</ul>`;
}
function activityList(items) {
  if (!items.length) return `<p class="muted">Nothing yet.</p>`;
  return `<ul class="list">${items.map((a) => `<li><span class="grow">${a.by ? `<b>${esc(memberName(S.ws, a.by))}</b> ` : ""}${esc(a.text)}</span><span class="muted small">${esc(when(a.at))}</span></li>`).join("")}</ul>`;
}
function taskButton(t) {
  if (t.status === "todo") return `<button class="btn small" data-act="setTask" data-id="${t.id}" data-status="doing">Start</button>`;
  if (t.status === "doing") return `<button class="btn small" data-act="setTask" data-id="${t.id}" data-status="done">Finish</button>`;
  return "";
}

// ---------- Pop-up form ----------
// fields: [{ name, label, type: text|textarea|date|number|select|password|email, options, hint, required }]
function form(title, fields, values, onSave, onDelete, saveLabel = "Save", deleteLabel = "Delete") {
  const control = (f) => {
    const v = values[f.name] ?? "";
    const base = `name="${f.name}" ${f.required ? "required" : ""}`;
    if (f.type === "textarea") return `<textarea ${base}>${esc(v)}</textarea>`;
    if (f.type === "select") return `<select ${base}>${f.options.map(([val, label]) => `<option value="${esc(val)}" ${val === v ? "selected" : ""}>${esc(label)}</option>`).join("")}</select>`;
    return `<input ${base} type="${f.type ?? "text"}" value="${esc(v)}" ${f.type === "number" ? 'step="any" min="0"' : ""}>`;
  };
  dialog.className = "";
  dialog.innerHTML = `<form><h2>${esc(title)}</h2>${fields.map((f) => `<label>${esc(f.label)}${f.hint ? `<small>${esc(f.hint)}</small>` : ""}${control(f)}</label>`).join("")}
<p class="err"></p><div class="row"><button class="btn">${esc(saveLabel)}</button><button type="button" class="btn plain" data-close>Cancel</button>${onDelete ? `<span style="margin-left:auto"></span><button type="button" class="btn danger" data-delete>${esc(deleteLabel)}</button>` : ""}</div></form>`;
  const el = $("form", dialog);
  const attempt = async (fn) => {
    try {
      await fn();
      dialog.close();
      render();
    } catch (err) {
      $(".err", dialog).textContent = err.message;
    }
  };
  el.onsubmit = (e) => {
    e.preventDefault();
    attempt(() => onSave(Object.fromEntries(new FormData(el))));
  };
  $("[data-close]", dialog).onclick = () => dialog.close();
  if (onDelete) $("[data-delete]", dialog).onclick = () => attempt(onDelete);
  dialog.showModal();
}

const projectFields = () => [
  { name: "name", label: "Project name", required: true },
  { name: "description", label: "What is it about?", type: "textarea" },
  { name: "status", label: "Status", type: "select", options: Object.entries(PROJECT_STATUS) },
  { name: "start", label: "Start date", type: "date" },
  { name: "end", label: "End date", type: "date" },
  { name: "donor", label: "Donor or client" },
  { name: "budget", label: "Budget", type: "number" },
  { name: "spent", label: "Spent so far", type: "number" },
  { name: "notify", label: "Email these people when a task starts or finishes", hint: "Email addresses with a comma between them. Leave empty for no emails." },
];
const taskFields = () => [
  { name: "title", label: "Task", required: true },
  { name: "projectId", label: "Project", type: "select", options: S.ws.projects.map((p) => [p.id, p.name]) },
  { name: "assigneeId", label: "Who does it?", type: "select", options: [["", "Nobody yet"], ...S.ws.members.map((m) => [m.id, m.name])] },
  { name: "due", label: "Due date", type: "date" },
  { name: "status", label: "Status", type: "select", options: Object.entries(TASK_STATUS) },
  { name: "notes", label: "Notes", type: "textarea" },
];
const indicatorFields = [
  { name: "name", label: "What do you count?", hint: "For example: People trained, Wells repaired", required: true },
  { name: "unit", label: "Counted in", hint: "For example: people, wells, households" },
  { name: "target", label: "Target (the number you want to reach)", type: "number" },
];
const confirmDelete = (what) => {
  if (!confirm(`Delete ${what}? This can't be undone.`)) throw new Error("Not deleted.");
};

// ---------- Things buttons do ----------
const actions = {
  logout: () => {
    ui.auth = "login";
    run(api("logout", {}));
  },
  slim: () => {
    ui.slim = !ui.slim;
    try {
      localStorage.setItem("ururi-slim", ui.slim ? "1" : "");
    } catch {}
    render();
  },
  setView: ({ view }) => {
    ui.view = view;
    render();
  },
  // First choose a template (or blank), then fill in the project's details.
  newProject: () => {
    dialog.className = "wide";
    dialog.innerHTML = `<h2>Start a project</h2><p class="muted">Pick a template to begin with its first tasks already written, or start with a blank project. You can change everything afterwards.</p>${templateCards()}<div class="row"><button class="btn plain" data-act="closeDialog">Cancel</button></div>`;
    dialog.showModal();
  },
  closeDialog: () => dialog.close(),
  restore: ({ id }) => run(api("restore", { id }).then(() => toast("Project restored."))),
  erase: ({ id }) => {
    const p = S.ws.bin.find((x) => x.id === id);
    if (confirm(`Delete "${p.name}" for good, with its ${p.tasks} tasks? This can't be undone.`)) run(api("erase", { id }));
  },
  useTemplate: ({ tpl }) => {
    if (dialog.open) dialog.close();
    const t = TEMPLATES.find((x) => x.key === tpl);
    form(t ? `New project: ${t.name}` : "New project", projectFields(), { name: t?.name ?? "", description: t?.description ?? "", status: "planning", start: today, notify: S.me.email }, async (v) => {
      const out = await api("project", { ...v, template: tpl });
      location.hash = `#/project/${out.id}`;
    });
  },
  editProject: ({ id }) => {
    const p = project(id);
    form("Edit project", projectFields(), { ...p, notify: (p.notify ?? []).join(", "), budget: p.budget || "", spent: p.spent || "" }, (v) => api("project", { ...v, id }), async () => {
      if (!confirm(`Move "${p.name}" to the bin? You can restore it for ${BIN_DAYS} days.`)) throw new Error("Not moved.");
      await api("remove", { type: "project", id });
      location.hash = "#/projects";
      toast(`"${p.name}" is in the bin.`);
    }, "Save", "Move to bin");
  },
  newTask: ({ pid }) => {
    if (!S.ws.projects.length) return toast("Make a project first. Tasks live inside projects.");
    form("New task", taskFields(), { projectId: pid || S.ws.projects[0].id, assigneeId: S.me.id, status: "todo" }, (v) => api("task", v));
  },
  editTask: ({ id }) => {
    const t = S.ws.tasks.find((x) => x.id === id);
    form("Edit task", taskFields(), t, (v) => api("task", { ...v, id }), async () => {
      confirmDelete(`the task "${t.title}"`);
      await api("remove", { type: "task", id });
    });
  },
  setTask: ({ id, status }) => {
    const t = S.ws.tasks.find((x) => x.id === id);
    const p = project(t.projectId);
    run(
      api("task", { ...t, status }).then(() => {
        const sent = (p.notify ?? []).length && status !== "todo";
        toast(`${status === "done" ? "Finished" : status === "doing" ? "Started" : "Moved back"}: ${t.title}${sent ? (S.mailOn ? ". Email sent." : ". Email saved (see Team page).") : ""}`);
      }),
    );
  },
  newIndicator: ({ pid }) => form("New indicator", indicatorFields, {}, (v) => api("indicator", { ...v, projectId: pid })),
  editIndicator: ({ id }) => {
    const ind = S.ws.indicators.find((x) => x.id === id);
    form("Edit indicator", indicatorFields, { ...ind, target: ind.target || "" }, (v) => api("indicator", { ...v, id, projectId: ind.projectId }), async () => {
      confirmDelete(`the indicator "${ind.name}" and its numbers`);
      await api("remove", { type: "indicator", id });
    });
  },
  addEntry: ({ id }) => {
    const ind = S.ws.indicators.find((x) => x.id === id);
    form(
      `Add a number: ${ind.name}`,
      [
        { name: "value", label: `How many ${ind.unit || ""} this time?`, hint: "Only the new amount. URURI adds it to the total.", type: "number", required: true },
        { name: "date", label: "Date", type: "date" },
        { name: "note", label: "Note (where, who, how)" },
      ],
      { date: today },
      (v) => api("entry", { ...v, indicatorId: id }),
    );
  },
  delEntry: ({ id, ind }) => confirm("Remove this number?") && run(api("remove", { type: "entry", id, indicatorId: ind })),
  month: ({ step }) => {
    const d = new Date(`${ui.month}-15T12:00:00`);
    d.setMonth(d.getMonth() + Number(step));
    ui.month = ymd(d).slice(0, 7);
    render();
  },
  copy: ({ text }) => navigator.clipboard.writeText(text).then(() => toast("Copied."), () => toast("Could not copy. Select the text and copy it yourself.")),
  print: () => window.print(),
  emailReport: () =>
    form("Email this report", [{ name: "to", label: "Send to", hint: "Email addresses with a comma between them.", required: true }], { to: S.me.email }, async (v) => {
      await api("report", { to: v.to, projectId: ui.report.projectId, from: ui.report.from, to_date: ui.report.to });
      const how = S.ws.mail[0]?.how;
      toast(how === "sent" ? "Report sent." : how === "saved" ? "Email isn't connected yet, so the report was saved on this computer (see Team page)." : "The email could not be sent.");
    }),
  csvTasks: () =>
    download("ururi-tasks.csv", [["Project", "Task", "Who", "Status", "Due", "Started", "Finished"], ...reportTasks().map((t) => [project(t.projectId)?.name, t.title, t.assigneeId ? memberName(S.ws, t.assigneeId) : "", TASK_STATUS[t.status], t.due, (t.startedAt ?? "").slice(0, 10), (t.doneAt ?? "").slice(0, 10)])]),
  csvNumbers: () =>
    download("ururi-indicators.csv", [
      ["Project", "Indicator", "Counted in", "Target", "Date", "Number", "Note"],
      ...S.ws.indicators.filter((i) => !ui.report.projectId || i.projectId === ui.report.projectId).flatMap((i) => (i.entries.length ? i.entries : [{}]).map((e) => [project(i.projectId)?.name, i.name, i.unit, i.target, e.date, e.value, e.note])),
    ]),
  renameWs: () => form("Workspace name", [{ name: "name", label: "Name of your organisation or team", required: true }], { name: S.ws.name }, (v) => api("workspace", v)),
  removeMember: ({ id }) => confirm(`Remove ${memberName(S.ws, id)} from the team? Their account is deleted and their tasks become unassigned.`) && run(api("removemember", { id })),
};
const reportTasks = () => S.ws.tasks.filter((t) => !ui.report.projectId || t.projectId === ui.report.projectId);
function download(name, rows) {
  // Cells that start with = + - @ get a ' in front so a spreadsheet never runs them as a formula.
  const cell = (c) => `"${String(c ?? "").replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"`;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([`﻿${rows.map((r) => r.map(cell).join(",")).join("\r\n")}`], { type: "text/csv" }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

// ---------- Pages: each returns { title, buttons, body } ----------
function projectCard(p) {
  const ts = tasksOf(S.ws, p.id);
  const late = ts.filter((t) => overdue(t)).length;
  const inds = indicatorsOf(S.ws, p.id).length;
  // The members of a project are the people who have a task in it.
  const people = [...new Set(ts.map((t) => t.assigneeId).filter(Boolean))].map(member).filter(Boolean);
  const pct = progress(S.ws, p);
  const extra = `${ui.view === "grid" ? badge(p.status, PROJECT_STATUS[p.status]) : ""}${late ? badge("bad", `${late} overdue`) : ""}`;
  return `<a class="card pcard" href="#/project/${p.id}" draggable="true" data-drag="project:${p.id}" data-name="${esc(p.name.toLowerCase())}">
<h3>${esc(p.name)}</h3><p>${esc(p.description)}</p>
<div class="prog"><span>Progress</span><b>${pct}%</b></div><div class="bar"><i style="width:${pct}%"></i></div>
<div class="meta"><span class="avs" title="${esc(people.map((m) => m.name).join(", "))}">${people.slice(0, 2).map((m) => avatar(m, 26)).join("")}</span><span>${people.length ? count(people.length, "member") : "No members yet"}</span><span class="pill">${count(inds, "indicator")}</span></div>
${extra ? `<div class="meta">${extra}</div>` : ""}</a>`;
}
const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const templateCards = () => `<div class="tpls"><button class="tpl blank" data-act="useTemplate" data-tpl=""><b>+ Blank project</b><span>Start empty and add your own tasks.</span></button>
${TEMPLATES.map((t) => `<button class="tpl" data-act="useTemplate" data-tpl="${t.key}"><b>${esc(t.name)}</b><span>${esc(t.description)}</span><small>${count(t.tasks.length, "task")}${t.indicators.length ? ` · ${count(t.indicators.length, "indicator")}` : ""}</small></button>`).join("")}</div>`;
const emptyStart = () => `<div class="welcome"><h2>Welcome to URURI</h2><p>Start your first project from a template, or begin with a blank one. URURI turns your tasks and numbers into a dashboard and reports.</p><button class="btn" data-act="tourStart" style="margin-top:12px">Show me how it works</button></div>${templateCards()}`;

const pages = {
  dashboard() {
    const ws = S.ws;
    if (!ws.projects.length) return { title: "Dashboard", body: emptyStart() };
    const open = ws.tasks.filter((t) => t.status !== "done");
    const late = open.filter((t) => overdue(t));
    const weekAgo = Date.now() - 7 * 86_400_000;
    const tiles = [
      [ws.projects.filter((p) => p.status === "active").length, "active projects", ""],
      [open.length, "tasks still open", ""],
      [late.length, "tasks overdue", late.length ? "bad" : ""],
      [ws.tasks.filter((t) => t.doneAt && Date.parse(t.doneAt) >= weekAgo).length, "finished in the last 7 days", ""],
    ];
    const weeks = weeklyDone(ws, 8);
    const max = Math.max(1, ...weeks.map((w) => w.count));
    const chart = `<svg class="chart" viewBox="0 0 336 150" role="img" aria-label="Tasks finished each week: ${weeks.map((w) => `${niceDate(w.start).slice(0, -5)}: ${w.count}`).join(", ")}">
${weeks.map((w, i) => {
  const h = Math.round((w.count / max) * 96);
  const x = 6 + i * 41;
  return `<rect x="${x}" y="${118 - h}" width="30" height="${Math.max(h, 1)}" rx="3" fill="${w.count ? "var(--blue)" : "var(--line)"}"><title>Week of ${niceDate(w.start)}: ${w.count}</title></rect><text class="n" x="${x + 15}" y="${112 - h}" text-anchor="middle">${w.count}</text><text x="${x + 15}" y="134" text-anchor="middle">${Number(w.start.slice(8))}/${Number(w.start.slice(5, 7))}</text>`;
}).join("")}<text x="6" y="148">week starting (day/month)</text></svg>`;
    const mine = open.filter((t) => t.assigneeId === S.me.id).sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999")).slice(0, 6);
    const live = ws.projects.filter((p) => ["active", "planning", "on_hold"].includes(p.status));
    const inds = ws.indicators.filter((i) => project(i.projectId)?.status === "active");
    return {
      title: "Dashboard",
      buttons: `<button class="btn plain" data-act="newTask">+ Task</button><button class="btn" data-act="newProject">+ New project</button>`,
      body: `<div class="tiles">${tiles.map(([n, label, cls]) => `<div class="tile ${cls}"><b>${n}</b><span>${label}</span></div>`).join("")}</div>
<div class="grid2"><div class="stack">
<div class="box"><h2>What needs attention</h2>${insightList(insights(ws).slice(0, 10))}</div>
<div class="box"><h2>Project progress</h2><ul class="list">${live.map((p) => `<li><a class="grow" href="#/project/${p.id}">${esc(p.name)}</a>${badge(p.status, PROJECT_STATUS[p.status])}<span style="width:170px">${bar(progress(ws, p))}</span></li>`).join("") || `<li class="muted">No running projects.</li>`}</ul></div>
<div class="box"><h2>Results so far</h2>${inds.length ? `<ul class="list">${inds.map((i) => `<li><span class="grow">${esc(i.name)}<br><span class="muted small">${esc(project(i.projectId).name)} · ${fmt(total(i))} of ${fmt(i.target)} ${esc(i.unit)}</span></span><span style="width:170px">${bar(reached(i))}</span></li>`).join("")}</ul>` : `<p class="muted">Add indicators to an active project to see results here.</p>`}</div>
</div><div class="stack">
<div class="box"><h2>Tasks finished each week</h2>${chart}</div>
<div class="box"><h2>My next tasks</h2>${mine.length ? `<ul class="list">${mine.map((t) => `<li><span class="grow"><a href="#/project/${t.projectId}">${esc(t.title)}</a><br><span class="small">${dueText(t)} <span class="muted">· ${esc(project(t.projectId)?.name)}</span></span></span>${taskButton(t)}</li>`).join("")}</ul>` : `<p class="muted">You have no open tasks.</p>`}</div>
<div class="box"><h2>Latest activity</h2>${activityList(ws.activity.slice(0, 8))}</div>
</div></div>`,
    };
  },

  projects() {
    const ws = S.ws;
    if (!ws.projects.length && !ws.bin.length) return { title: "Projects", body: emptyStart() };
    const left = (p) => Math.max(0, BIN_DAYS - Math.floor((Date.now() - Date.parse(p.trashedAt)) / 86_400_000));
    const body =
      ui.view === "bin"
        ? `<div class="binhead"><h2>Bin</h2><p class="muted">Cancelled and deleted projects wait here. Restore one to get it back with all its tasks and numbers. After ${BIN_DAYS} days in the bin a project is deleted for good.</p></div>
${ws.bin.length ? `<div class="cards">${ws.bin.map((p) => `<div class="card bincard"><h3>${esc(p.name)}</h3><p>${esc(p.description)}</p>
<div class="meta"><span>${count(p.tasks, "task")}</span><span>Moved here ${esc(niceDate(p.trashedAt))}${p.trashedBy && member(p.trashedBy) ? ` by ${esc(member(p.trashedBy).name)}` : ""}</span></div>
<div class="meta">${badge(left(p) <= 5 ? "bad" : "warn", left(p) === 0 ? "Deleted today" : `${count(left(p), "day")} left`)}</div>
<div class="row" style="margin-top:12px"><button class="btn small" data-act="restore" data-id="${p.id}">Restore</button><button class="btn danger small" data-act="erase" data-id="${p.id}">Delete for good</button></div></div>`).join("")}</div>` : `<div class="empty"><h2>The bin is empty</h2><p>When you move a project to the bin, it stays here for ${BIN_DAYS} days.</p></div>`}`
        : ui.view === "grid"
        ? `<div class="cards">${ws.projects.map(projectCard).join("")}</div>`
        : `<div class="board">${Object.entries(PROJECT_STATUS).map(([key, label]) => {
            const list = ws.projects.filter((p) => p.status === key);
            return `<div class="col" data-drop="project:${key}"><header>${badge(key, label)} (${list.length})</header>${list.map(projectCard).join("") || `<div class="none">Drag a project here</div>`}</div>`;
          }).join("")}</div>`;
    return {
      title: "Projects",
      body: `<div class="toolbar"><label class="search">${ICONS.search}<input type="search" id="search" placeholder="Search projects…" aria-label="Search projects"></label>
<div class="seg"><button class="${ui.view === "grid" ? "on" : ""}" data-act="setView" data-view="grid" aria-pressed="${ui.view === "grid"}">${ICONS.dashboard}Grid</button><button class="${ui.view === "kanban" ? "on" : ""}" data-act="setView" data-view="kanban" aria-pressed="${ui.view === "kanban"}">${ICONS.columns}Kanban</button></div>
<button class="binbtn ${ui.view === "bin" ? "on" : ""}" data-act="setView" data-view="bin" data-drop="project:bin" title="Bin: cancelled and deleted projects. Drag a project here to remove it." aria-label="Bin, ${ws.bin.length} inside" aria-pressed="${ui.view === "bin"}">${ICONS.bin}${ws.bin.length ? `<i class="dot grey">${ws.bin.length}</i>` : ""}</button>
<button class="btn big" data-act="newProject">${ICONS.plus}New project</button></div>${body}`,
    };
  },

  project(id) {
    const ws = S.ws;
    const p = project(id);
    if (!p) return { title: "Project not found", body: `<p>This project was deleted. <a href="#/projects">See all projects</a></p>` };
    const ts = tasksOf(ws, id);
    const facts = [p.start || p.end ? `${niceDate(p.start) || "?"} to ${niceDate(p.end) || "?"}` : "", p.donor ? `Donor: ${p.donor}` : "", p.budget > 0 ? `Budget: ${fmt(p.spent)} spent of ${fmt(p.budget)}` : ""].filter(Boolean);
    const col = (key) => {
      const list = ts.filter((t) => t.status === key).sort((a, b) => (key === "done" ? (b.doneAt ?? "").localeCompare(a.doneAt ?? "") : (a.due || "9999").localeCompare(b.due || "9999")));
      return `<div class="col" data-drop="task:${key}"><header>${badge(key, TASK_STATUS[key])} (${list.length})</header>${list.map((t) => `<div class="task" draggable="true" data-drag="task:${t.id}" data-act="editTask" data-id="${t.id}"><b>${esc(t.title)}</b>
<div class="meta"><span class="person">${t.assigneeId ? avatar(member(t.assigneeId), 20) : ""}${esc(t.assigneeId ? memberName(ws, t.assigneeId) : "Nobody yet")}</span>${key === "done" ? `<span>Finished ${esc(niceDate(t.doneAt))}</span>` : dueText(t)}</div>${taskButton(t)}</div>`).join("") || `<div class="none">Nothing here</div>`}</div>`;
    };
    const inds = indicatorsOf(ws, id);
    return {
      title: p.name,
      back: `<a class="back" href="#/projects">← All projects</a>`,
      buttons: `<a class="btn plain" href="#/reports" data-act="reportFor" data-id="${id}">Report</a><button class="btn plain" data-act="editProject" data-id="${id}">Edit</button><button class="btn" data-act="newTask" data-pid="${id}">+ Task</button>`,
      body: `<div class="row">${badge(p.status, PROJECT_STATUS[p.status])}${facts.map((f) => `<span class="muted">${esc(f)}</span>`).join("<span class='muted'>·</span>")}</div>
${p.description ? `<p style="margin-top:8px;max-width:760px">${esc(p.description)}</p>` : ""}
<div style="max-width:420px;margin-top:12px">${bar(progress(ws, p))}</div>
<div class="section"><h2>Key points</h2>${insightList(insights(ws, id))}</div>
<div class="section"><div class="row"><h2>Tasks</h2><span class="muted small">Press Start and Finish as you work. ${(p.notify ?? []).length ? `An email goes to ${esc(p.notify.join(", "))}.` : "No emails are set for this project."}</span></div><div class="board tasks">${["todo", "doing", "done"].map(col).join("")}</div></div>
<div class="section"><div class="row"><h2>Indicators (the numbers you count)</h2><button class="btn plain small" data-act="newIndicator" data-pid="${id}">+ Indicator</button></div>
${inds.length ? `<div class="cards">${inds.map((i) => `<div class="ind"><h3>${esc(i.name)}</h3><div class="num"><b>${fmt(total(i))}</b> of ${fmt(i.target)} ${esc(i.unit)}</div>${bar(reached(i))}
<div class="row" style="margin-top:10px"><button class="btn small" data-act="addEntry" data-id="${i.id}">+ Add a number</button><button class="btn plain small" data-act="editIndicator" data-id="${i.id}">Edit</button></div>
${i.entries.length ? `<details><summary>${i.entries.length} number${i.entries.length === 1 ? "" : "s"} recorded</summary><ul class="list" style="margin-top:8px">${[...i.entries].reverse().map((e) => `<li><span class="grow"><b>${fmt(e.value)}</b> on ${esc(niceDate(e.date))}${e.note ? ` <span class="muted">· ${esc(e.note)}</span>` : ""}</span><button class="x" title="Remove" aria-label="Remove this number" data-act="delEntry" data-id="${e.id}" data-ind="${i.id}">×</button></li>`).join("")}</ul></details>` : ""}</div>`).join("")}</div>` : `<p class="muted">No indicators yet. An indicator is something you count, like "People trained", with a target.</p>`}</div>
<div class="section"><h2>Activity</h2>${activityList(ws.activity.filter((a) => a.projectId === id).slice(0, 12))}</div>`,
    };
  },

  tasks() {
    const ws = S.ws;
    const list = ws.tasks
      .filter((t) => (ui.who === "me" ? t.assigneeId === S.me.id : true) && (ui.show === "open" ? t.status !== "done" : ui.show === "done" ? t.status === "done" : true))
      .sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"));
    const pick = (key, options) => `<select data-ui="${key}" style="width:auto" aria-label="Filter">${options.map(([v, l]) => `<option value="${v}" ${ui[key] === v ? "selected" : ""}>${l}</option>`).join("")}</select>`;
    return {
      title: "Tasks",
      buttons: `${pick("who", [["me", "My tasks"], ["all", "Everyone's tasks"]])}${pick("show", [["open", "Open"], ["done", "Done"], ["all", "Open and done"]])}<button class="btn" data-act="newTask">+ Task</button>`,
      body: list.length
        ? `<div class="scroll"><table class="t"><tr><th>Task</th><th>Project</th><th>Who</th><th>Due</th><th>Status</th><th></th></tr>${list.map((t) => `<tr class="click" data-act="editTask" data-id="${t.id}"><td><b>${esc(t.title)}</b></td><td>${esc(project(t.projectId)?.name)}</td><td>${esc(t.assigneeId ? memberName(ws, t.assigneeId) : "Nobody yet")}</td><td>${t.status === "done" ? esc(niceDate(t.due)) : dueText(t)}</td><td>${badge(t.status, TASK_STATUS[t.status])}</td><td>${taskButton(t)}</td></tr>`).join("")}</table></div>`
        : `<div class="empty"><h2>No tasks here</h2><p>${ws.projects.length ? "Change the filter above, or add a task." : "Make a project first. Tasks live inside projects."}</p></div>`,
    };
  },

  calendar() {
    const ws = S.ws;
    const first = `${ui.month}-01`;
    const offset = (new Date(`${first}T12:00:00`).getDay() + 6) % 7;
    const days = new Date(Number(ui.month.slice(0, 4)), Number(ui.month.slice(5)), 0).getDate();
    const cells = Math.ceil((offset + days) / 7) * 7;
    let grid = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => `<div class="head">${d}</div>`).join("");
    for (let i = 0; i < cells; i++) {
      const day = addDays(first, i - offset);
      const items = [
        ...ws.tasks.filter((t) => t.due === day).map((t) => `<a class="${t.status === "done" ? "done" : overdue(t) ? "late" : ""}" href="#/project/${t.projectId}" title="${esc(t.title)} (${esc(project(t.projectId)?.name)})">${esc(t.title)}</a>`),
        ...ws.projects.filter((p) => p.end === day).map((p) => `<a class="end" href="#/project/${p.id}" title="Project ends: ${esc(p.name)}">Ends: ${esc(p.name)}</a>`),
      ];
      grid += `<div class="${day.slice(0, 7) === ui.month ? "" : "out"} ${day === today ? "today" : ""}"><span class="d">${Number(day.slice(8))}</span>${items.join("")}</div>`;
    }
    const url = `${location.origin}${S.calPath}${ui.calAll}`;
    const local = ["localhost", "127.0.0.1"].includes(location.hostname);
    return {
      title: "Calendar",
      buttons: `<button class="btn plain" data-act="month" data-step="-1" aria-label="Month before">←</button><b style="min-width:130px;text-align:center">${new Date(`${first}T12:00:00`).toLocaleDateString("en-GB", { month: "long", year: "numeric" })}</b><button class="btn plain" data-act="month" data-step="1" aria-label="Next month">→</button>`,
      body: `<div class="cal">${grid}</div>
<div class="box section noprint"><h2>See these dates in your phone's calendar</h2>
<p class="muted" style="max-width:720px">This is your own calendar address. Add it once in Apple Calendar, Google Calendar or Outlook ("subscribe" or "add from URL"). Your open tasks then appear there by themselves, with a reminder at 9:00 the day before.</p>
<div class="row" style="margin-top:12px"><select data-ui="calAll" style="width:auto" aria-label="Which tasks"><option value="">Only my tasks</option><option value="&all=1" ${ui.calAll ? "selected" : ""}>Everyone's tasks</option></select>
<input readonly value="${esc(url)}" style="flex:1;min-width:220px" aria-label="Calendar address" onfocus="this.select()"><button class="btn plain" data-act="copy" data-text="${esc(url)}">Copy</button>
<a class="btn" href="${esc(url.replace(/^https?:/, "webcal:"))}">Subscribe</a><a class="btn plain" href="${esc(url)}" download="ururi.ics">Download file</a></div>
${local ? `<p class="small" style="margin-top:10px;color:var(--warn)">URURI is running only on this computer right now, so a phone can't reach this address yet. "Subscribe" works for the Calendar app on this Mac. For a phone, use "Download file" and send it to yourself (a one-time copy), or put URURI online.</p>` : ""}
<p class="muted small" style="margin-top:8px">Keep this address private: anyone who has it can read these task names.</p></div>`,
    };
  },

  reports() {
    const ws = S.ws;
    const r = ui.report;
    if (r.projectId && !project(r.projectId)) r.projectId = "";
    return {
      title: "Reports",
      buttons: `<button class="btn plain" data-act="csvTasks">Tasks (Excel)</button><button class="btn plain" data-act="csvNumbers">Numbers (Excel)</button><button class="btn plain" data-act="emailReport">Email it</button><button class="btn" data-act="print">Print or save as PDF</button>`,
      body: `<div class="row noprint"><label style="margin:0;flex:1;min-width:200px">Report about<select data-ui="report.projectId"><option value="">All projects</option>${ws.projects.map((p) => `<option value="${p.id}" ${r.projectId === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label>
<label style="margin:0">From<input type="date" data-ui="report.from" value="${r.from}"></label><label style="margin:0">To<input type="date" data-ui="report.to" value="${r.to}"></label></div>
<div class="paper">${reportHtml(ws, r)}</div>`,
    };
  },

  team() {
    const ws = S.ws;
    const owner = S.me.role === "owner";
    const link = `${location.origin}/?join=${ws.joinCode}`;
    const HOW = { sent: badge("good", "Sent"), saved: badge("warn", "Saved, not sent"), failed: badge("bad", "Failed") };
    return {
      title: "Team",
      buttons: owner ? `<button class="btn plain" data-act="renameWs">Rename workspace</button>` : "",
      body: `<div class="stack"><div class="box"><h2>People in ${esc(ws.name)}</h2><div class="scroll"><table class="t"><tr><th>Name</th><th>Email</th><th>Role</th><th>Open tasks</th><th></th></tr>
${ws.members.map((m) => `<tr><td><span class="person">${avatar(m, 28)}<b>${esc(m.name)}</b>${m.id === S.me.id ? " (you)" : ""}</span></td><td>${esc(m.email)}</td><td>${m.role === "owner" ? "Owner" : "Member"}</td><td>${ws.tasks.filter((t) => t.assigneeId === m.id && t.status !== "done").length}</td><td>${owner && m.id !== S.me.id ? `<button class="btn danger small" data-act="removeMember" data-id="${m.id}">Remove</button>` : ""}</td></tr>`).join("")}</table></div></div>
<div class="box"><h2>Invite someone</h2><p class="muted">Send this link to a colleague. They make their own account and join this workspace.</p>
<div class="row" style="margin-top:10px"><input readonly value="${esc(link)}" style="flex:1;min-width:220px" aria-label="Invite link" onfocus="this.select()"><button class="btn plain" data-act="copy" data-text="${esc(link)}">Copy</button></div></div>
<div class="box"><h2>Emails</h2><p class="muted" style="margin-bottom:10px">${S.mailOn ? "Email is connected. URURI sends an email when a task starts or finishes, when someone gets a task, and when you email a report." : "Email is not connected yet, so nothing is really sent. Each email is saved as a file on this computer (in the folder data/outbox) so you can see what it would look like."}</p>
${ws.mail.length ? `<div class="scroll"><table class="t"><tr><th>When</th><th>To</th><th>Subject</th><th></th></tr>${ws.mail.slice(0, 15).map((m) => `<tr><td class="small">${esc(when(m.at))}</td><td>${esc(m.to.join(", "))}</td><td>${esc(m.subject)}</td><td>${HOW[m.how] ?? ""}</td></tr>`).join("")}</table></div>` : `<p class="muted">No emails yet.</p>`}</div></div>`,
    };
  },
};
actions.reportFor = ({ id }) => {
  ui.report.projectId = id;
};

// ---------- Log in / sign up ----------
function authPage() {
  const join = Boolean(joinCode && ui.joinOrg);
  const signup = ui.auth === "signup" || join;
  app.innerHTML = `<div class="auth"><a class="brand" href="#/" style="text-decoration:none" title="URURI home">${LOGO}URU<span>RI</span></a>
<p class="lead">${join ? `Join <b>${esc(ui.joinOrg)}</b> on URURI.` : "Projects, tasks and reports in one clear place."}</p>
<form id="auth">${signup ? `<label>Your name<input name="name" required autocomplete="name"></label>${join ? "" : `<label>Organisation or team name<input name="org" required></label>`}` : ""}
<label>Email<input name="email" type="email" required autocomplete="email"></label>
<label>Password${signup ? "<small>At least 8 characters.</small>" : ""}<input name="password" type="password" required minlength="${signup ? 8 : 1}" autocomplete="${signup ? "new-password" : "current-password"}"></label>
<p class="err"></p><button class="btn">${signup ? (join ? "Join the team" : "Create my workspace") : "Log in"}</button></form>
<p class="switch">${signup ? `Already have an account? <button data-auth="login">Log in</button>` : `New here? <button data-auth="signup">Create a workspace</button>`}</p>
<p class="switch small"><a href="#/privacy">Privacy policy</a> · <a href="#/contact">Contact us</a></p></div>`;
  $("#auth").onsubmit = async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.target));
    try {
      await api(signup ? "signup" : "login", signup && join ? { ...v, code: joinCode } : v);
      history.replaceState(null, "", "/#/dashboard"); // also drops the invite code from the address
      if (signup && !join) startTour();
      render();
    } catch (err) {
      $(".err", app).textContent = err.message;
    }
  };
  $("[data-auth]", app).onclick = (e) => {
    ui.auth = e.target.dataset.auth;
    if (ui.auth === "login") ui.joinOrg = null;
    if (location.hash === `#/${ui.auth}`) authPage();
    else location.hash = `#/${ui.auth}`;
  };
}



// ---------- Settings, Privacy policy, Contact ----------
const CONTACT = "info@ururi.com";
Object.assign(pages, {
  settings() {
    const me = S.me;
    const owner = me.role === "owner";
    return {
      title: "Settings",
      body: `<div class="stack narrow">
<div class="box"><h2>Your profile</h2><div class="photo">${avatar(me, 72)}<div><div class="row"><label class="btn plain" for="photo" style="margin:0">Change picture</label>${me.avatar ? `<button class="btn plain" data-act="removePhoto">Remove</button>` : ""}</div>
<p class="muted small" style="margin-top:6px">Your team sees this picture next to your name and your tasks.</p><input type="file" id="photo" accept="image/png,image/jpeg,image/webp" hidden></div></div>
<form data-form="profile"><label>Your name<input name="name" required maxlength="100" value="${esc(me.name)}"></label><button class="btn" style="margin-top:14px">Save name</button></form></div>

<div class="box"><h2>Email and password</h2><form data-form="account"><label>Email<input name="email" type="email" required value="${esc(me.email)}" autocomplete="email"></label>
<label>New password<small>Leave empty to keep the one you have. At least 8 characters.</small><input name="next" type="password" minlength="8" autocomplete="new-password"></label>
<label>Your current password<small>Needed to change your email or password.</small><input name="current" type="password" required autocomplete="current-password"></label>
<button class="btn" style="margin-top:14px">Save</button></form></div>

<div class="box"><h2>Emails to you</h2><label class="check"><input type="checkbox" id="mailAssigned" ${me.mailAssigned ? "checked" : ""}><span>Email me when someone gives me a task</span></label>
<p class="muted small" style="margin-top:8px">Emails about tasks starting and finishing are set on each project (open a project, then Edit).</p></div>

<div class="box"><h2>Workspace</h2>${owner ? `<div class="photo">${S.ws.logo ? `<img class="logo wslogo big" src="${esc(S.ws.logo)}" alt="">` : LOGO}<div><div class="row"><label class="btn plain" for="wslogo" style="margin:0">Change company logo</label>${S.ws.logo ? `<button class="btn plain" data-act="removeLogo">Remove</button>` : ""}</div>
<p class="muted small" style="margin-top:6px">Your logo replaces the URURI mark in the menu and sits at the top of your reports. A square PNG works best.</p><input type="file" id="wslogo" accept="image/png,image/jpeg,image/webp" hidden></div></div>
<form data-form="wsname"><label>Name of your organisation or team<input name="name" required maxlength="100" value="${esc(S.ws.name)}"></label><button class="btn" style="margin-top:14px">Save workspace name</button></form>` : `<p>You are a member of <b>${esc(S.ws.name)}</b>. Only the owner can rename it.</p>`}
<p class="muted small" style="margin-top:10px">People and invitations are on the <a href="#/team">Team page</a>. Calendar sync is on the <a href="#/calendar">Calendar page</a>.</p></div>

<div class="box"><h2>Delete my account</h2><p class="muted">This removes your name, email, picture and password for good. ${S.ws.members.length === 1 ? "You are the only person here, so the workspace and all its projects are deleted too." : "Your tasks stay in the workspace without a person."}</p>
<button class="btn danger" style="margin-top:12px" data-act="deleteAccount">Delete my account</button></div>
<p class="muted small"><a href="#/privacy">Privacy policy</a> · <a href="#/contact">Contact us</a></p></div>`,
    };
  },

  privacy: () => ({
    title: "Privacy policy",
    body: `<div class="doc"><p class="muted">Last updated: 13 November 2026</p>
<p>URURI is a tool for planning projects and reporting on them. This page says, in plain words, what we keep about you and what we do with it.</p>
<h2>What we keep</h2><ul>
<li><b>Your account:</b> your name, your email address, and your password. The password is stored scrambled, so nobody, including us, can read it.</li>
<li><b>Your picture,</b> if you add one.</li>
<li><b>Your team's work:</b> the projects, tasks, numbers and notes that you and your team type in, and a history of who changed what.</li>
<li><b>A list of emails URURI sent</b> for your workspace (who it went to and the subject).</li></ul>
<h2>What we use it for</h2><p>Only to run URURI for you: to show your team its projects, to build your dashboard and reports, and to send the emails you asked for. We do not sell your information, and we do not show adverts.</p>
<h2>Who can see it</h2><ul>
<li>The people in your workspace can see its projects, tasks and numbers, and each other's name, email and picture.</li>
<li>People in other workspaces cannot see anything of yours.</li>
<li>If you email a report, the people you send it to can read that report.</li>
<li>Your calendar address works without a password. Anyone you give it to can read your task names and dates, so keep it private.</li>
<li>The companies that host URURI and deliver its emails handle the data for us, only to provide that service.</li></ul>
<h2>Cookies</h2><p>URURI uses one cookie. It keeps you logged in for up to 30 days and is removed when you log out. There are no tracking or advertising cookies.</p>
<h2>Emails</h2><p>URURI emails you when a project you follow has a task started or finished, when someone gives you a task, and when someone sends you a report. You can turn off the "new task" email in Settings. Project emails are set by your team on each project.</p>
<h2>Your choices</h2><ul>
<li>Change your name, email, password and picture in Settings at any time.</li>
<li>Delete your account in Settings. Your name, email, picture and password are removed. Tasks you worked on stay with your team, without your name on them as the person responsible.</li>
<li>The owner of a workspace can remove people and delete projects.</li>
<li>Ask us for a copy of your information, or to delete it for you, at <a href="mailto:${CONTACT}">${CONTACT}</a>.</li></ul>
<h2>Changes</h2><p>If this policy changes, the date at the top changes, and we tell workspace owners about important changes by email.</p>
<h2>Questions</h2><p>Write to the URURI team at <a href="mailto:${CONTACT}">${CONTACT}</a> or use the <a href="#/contact">contact page</a>.</p></div>`,
  }),

  contact: () => ({
    title: "Contact us",
    body: `<div class="doc"><p>Questions, problems or ideas? The URURI team reads every message.</p>
<div class="box" style="margin:18px 0"><div class="row"><span>${ICONS.mail}</span><a href="mailto:${CONTACT}" style="font-size:18px;font-weight:700">${CONTACT}</a><button class="btn plain small" data-act="copy" data-text="${CONTACT}">Copy</button></div></div>
<h2>Or write it here</h2>
<form data-form="contact"><label>What is it about?<select name="topic"><option>A question</option><option>Something is not working</option><option>An idea for URURI</option><option>My data and privacy</option></select></label>
<label>Your message<textarea name="message" required style="min-height:130px"></textarea></label>
<button class="btn" style="margin-top:14px">Open in my email app</button>
<p class="muted small" style="margin-top:8px">This opens your own email app with the message ready. Press send there.</p></form></div>`,
  }),
});

// What the forms on those pages do when saved. Returning "stay" leaves the page as it is.
const forms = {
  profile: (v) => api("profile", { name: v.name }).then(() => toast("Name saved.")),
  account: (v) => api("account", v).then(() => toast("Saved.")),
  wsname: (v) => api("workspace", v).then(() => toast("Workspace name saved.")),
  contact: (v) => {
    const name = S ? `\n\n${S.me.name}, ${S.ws.name}` : "";
    location.href = `mailto:${CONTACT}?subject=${encodeURIComponent(`URURI: ${v.topic}`)}&body=${encodeURIComponent(v.message + name)}`;
    return "stay";
  },
};
document.addEventListener("submit", (e) => {
  const el = e.target.closest?.("form[data-form]");
  if (!el) return;
  e.preventDefault();
  Promise.resolve()
    .then(() => forms[el.dataset.form](Object.fromEntries(new FormData(el))))
    .then((out) => out === "stay" || render())
    .catch((err) => toast(err.message));
});
// A chosen picture is cut to a square and made small in the browser before it is sent.
async function usePhoto(file) {
  const img = file && (await createImageBitmap(file).catch(() => null));
  if (!img) return toast("That file is not a picture URURI can read. Try a JPG or PNG.");
  const size = 160;
  const canvas = Object.assign(document.createElement("canvas"), { width: size, height: size });
  const side = Math.min(img.width, img.height);
  canvas.getContext("2d").drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
  run(api("profile", { avatar: canvas.toDataURL("image/jpeg", 0.85) }).then(() => toast("Picture changed.")));
}
Object.assign(actions, {
  menu: () => {
    ui.menu = !ui.menu;
    render();
  },
  removePhoto: () => run(api("profile", { avatar: "" })),
  deleteAccount: () =>
    form("Delete my account", [{ name: "password", label: "Type your password to confirm", type: "password", required: true }], {}, async (v) => {
      await api("deleteaccount", v);
      location.hash = "";
      toast("Your account is deleted.");
    }, null, "Delete for good"),
});

// The privacy policy and contact page can be read without logging in.
function publicPage(name) {
  const page = pages[name]();
  document.title = `${page.title} · URURI`;
  app.innerHTML = `<div class="public"><header><a class="brandlink" href="#/">${LOGO}<div class="brand">URU<span>RI</span></div></a><a class="btn plain" href="#/login">Log in</a></header><main class="content enter"><h1 style="font-size:26px;margin-bottom:14px">${page.title}</h1>${page.body}</main></div>`;
}


// ---------- Welcome page (what people see before they log in) ----------
const FEATURES = [
  ["projects", "Every project on one board", "See what is planned, active, on hold and completed at a glance. Drag a project to move it."],
  ["tasks", "Tasks that report themselves", "Press Start and Finish as you work. The team gets an email and the progress updates by itself."],
  ["reports", "Count your results", "Set a target, like 500 people trained, and add numbers as the work goes on."],
  ["dashboard", "A dashboard in plain words", "URURI tells you what is late, what is behind target and what is going well."],
  ["mail", "Reports in one click", "For one project or all of them, for any dates. Print, save as PDF, email, or open in Excel."],
  ["calendar", "Deadlines in your phone", "Add your URURI calendar once and every due date shows up with a reminder."],
];
function welcomePage() {
  const card = (name, text, pct, people, inds, blur = "") => `<div class="card pcard ${blur}"><h3>${name}</h3><p>${text}</p><div class="prog"><span>Progress</span><b>${pct}%</b></div><div class="bar"><i style="width:${pct}%"></i></div>
<div class="meta"><span class="avs">${people.map((n) => avatar({ name: n }, 22)).join("")}</span><span>${people.length} members</span><span class="pill">${inds} indicators</span></div></div>`;
  const col = (key, cards) => `<div class="col"><header>${badge(key, PROJECT_STATUS[key])} (${cards.length})</header>${cards.join("")}</div>`;
  const line = (level, text, blur = "") => `<li class="${blur}">${badge(level, LEVEL[level])}<span class="grow">${text}</span></li>`;
  const result = (name, sub, pct, blur = "") => `<li class="${blur}"><span class="grow">${name}<br><span class="muted small">${sub}</span></span><span style="width:120px">${bar(pct)}</span></li>`;
  document.title = "URURI · Projects, tasks and reports in one clear place";
  app.innerHTML = `<div class="land">
<header class="lnav"><a class="brandlink" href="#/">${LOGO}<div class="brand">URU<span>RI</span></div></a>
<nav><button data-act="toFeatures">What it does</button><a href="#/contact">Contact</a></nav>
<div class="row"><button class="tool" data-act="theme" title="Dark or light" aria-label="Dark or light">${ui.theme === "dark" ? ICONS.sun : ICONS.moon}</button><a class="btn plain" href="#/login">Log in</a><a class="btn" href="#/signup">Sign up</a></div></header>

<section class="hero">
<h1>Less chaos. More clarity. Better decisions.</h1>
<p>URURI is a simple project management and reporting system. It takes your team from scattered work and raw data to clear dashboards and reports.</p>
<div class="row"><a class="btn big" href="#/signup">Create your workspace</a><a class="btn plain big" href="#/login">Log in</a></div></section>

<section class="demo" aria-label="A picture of URURI in use"><div class="demo-side">${LOGO}${["dashboard", "projects", "tasks", "calendar", "reports", "team"].map((k) => `<span class="${k === "projects" ? "on" : ""}">${ICONS[k]}</span>`).join("")}</div>
<div class="demo-main"><div class="demo-top"><b>Projects</b><span class="ongoing">${ICONS.projects}Ongoing 2</span></div>
<div class="board">${col("active", [card("Clean Water Initiative", "Repairing wells and bringing clean water to rural villages.", 71, ["Maryan Roble", "Jamal Musa"], 2), card("Education for All", "Getting children into class and training their teachers.", 40, ["Amina Hassan", "Omar Ali"], 2)])}
${col("on_hold", [card("Digital Literacy", "Basic computer and internet skills for young people.", 50, ["Jamal Musa", "Sahra Nur"], 1), card("Mobile Health Clinics", "Two teams giving basic health care in remote villages.", 20, ["Sahra Nur", "Omar Ali"], 2)])}
${col("completed", [card("Food Security Programme", "Seeds and farming training to improve harvests.", 100, ["Omar Ali", "Maryan Roble"], 1), card("Women's Skills Training", "Tailoring and business skills for 120 women.", 100, ["Amina Hassan", "Maryan Roble"], 3)])}</div></div>
<div class="demo-panel"><h3>What needs attention</h3><ul class="list">${line("bad", "Education for All: 2 tasks overdue.")}${line("warn", "Children enrolled is at 34% of its target with 75% of the time gone.")}${line("good", "Teachers trained reached its target.")}</ul>
<h3>Results so far</h3><ul class="list">${result("Wells repaired", "9 of 12 wells", 75)}${result("People with clean water", "3,350 of 6,000 people", 56)}${result("Teachers trained", "40 of 40 teachers", 100)}</ul></div></section>

<section class="feats" id="features"><h2>Everything a team needs to plan, do and report</h2>
<div class="featgrid">${FEATURES.map(([icon, title, text]) => `<div class="feat"><span class="ficon">${ICONS[icon]}</span><h3>${title}</h3><p>${text}</p></div>`).join("")}</div></section>

<section class="cta"><h2>Start with your first project today</h2><p>Create a workspace, name a project, and invite your team with one link.</p><a class="btn big" href="#/signup">Create your workspace</a></section>
<footer class="lfoot"><span>© ${new Date().getFullYear()} URURI</span><span><a href="#/privacy">Privacy policy</a> · <a href="#/contact">Contact us</a></span></footer></div>`;
}
actions.toFeatures = () => document.getElementById("features")?.scrollIntoView({ behavior: "smooth" });

// The company logo is fitted into a small square in the browser before it is sent. PNG keeps see-through backgrounds.
async function useLogo(file) {
  const img = file && (await createImageBitmap(file).catch(() => null));
  if (!img) return toast("That file is not a picture URURI can read. Try a PNG or JPG.");
  const size = 160;
  const canvas = Object.assign(document.createElement("canvas"), { width: size, height: size });
  const k = Math.min(size / img.width, size / img.height);
  const g = canvas.getContext("2d");
  const draw = () => g.drawImage(img, (size - img.width * k) / 2, (size - img.height * k) / 2, img.width * k, img.height * k);
  draw();
  let logo = canvas.toDataURL("image/png");
  if (logo.length > 78_000) {
    // Too heavy as PNG (a photo, usually): put it on white and save as JPG instead.
    g.fillStyle = "#fff";
    g.fillRect(0, 0, size, size);
    draw();
    logo = canvas.toDataURL("image/jpeg", 0.85);
  }
  run(api("workspace", { logo }).then(() => toast("Logo changed.")));
}
actions.removeLogo = () => run(api("workspace", { logo: "" }));

// ---------- First-time tour ----------
// Shown right after someone creates a workspace. They learn by doing: the project, the tasks
// and the indicator they make here are real. Only the "Try it" step is practice.
const TOUR = ["Project", "Tasks", "Try it", "Results"];
const startTour = () => {
  const p = S.ws.projects[0];
  ui.tour = { step: 0, pid: p?.id ?? null, practice: "todo", fresh: null, anim: true };
};
function endTour(message) {
  const pid = ui.tour?.pid;
  ui.tour = null;
  entering = true;
  const hash = pid && project(pid) ? `#/project/${pid}` : "#/dashboard";
  if (location.hash === hash) render();
  else location.hash = hash;
  if (message) toast(message);
}
Object.assign(actions, {
  tourStart: () => {
    startTour();
    render();
  },
  tourClose: () => endTour(),
  tourFinish: () => endTour("Your project is ready."),
  tourGo: ({ step }) => {
    ui.tour.step = Number(step);
    ui.tour.practice = "todo";
    ui.tour.anim = true;
    render();
  },
  practice: ({ to }) => {
    ui.tour.practice = to;
    render();
  },
});

function tourPage() {
  const t = ui.tour;
  const p = project(t.pid);
  const ts = p ? tasksOf(S.ws, p.id) : [];
  const maxStep = !p ? 0 : !ts.length ? 1 : 3;
  if (t.step > maxStep) t.step = maxStep;
  const next = (label = "Continue") => `<button class="btn big" data-act="tourGo" data-step="${t.step + 1}">${label} →</button>`;
  let head, lead, body;

  if (t.step === 0) {
    head = `Hello ${esc(S.me.name.split(" ")[0])}. What are you working on?`;
    lead = "Everything in URURI lives inside a project. Give your first one a name. You can change it later.";
    body = p
      ? `<div class="tdone pop">✓ Project created: <b>${esc(p.name)}</b></div>${next()}`
      : `<form id="tour0" class="tform"><input name="name" required maxlength="120" placeholder="For example: School feeding programme" aria-label="Project name"><button class="btn big">Create project</button></form>`;
  } else if (t.step === 1) {
    head = "What needs to be done first?";
    lead = "Type one thing your team has to do and press Add task. Add a few if you like.";
    body = `<div class="tpanel"><div class="tpanel-h">${badge("todo", "To do")}<span>${esc(p.name)}</span></div>
${ts.map((x) => `<div class="task ${x.id === t.fresh ? "pop" : ""}"><b>${esc(x.title)}</b></div>`).join("")}
<form id="tour1" class="tform"><input name="title" required maxlength="200" placeholder="${ts.length ? "Add another task" : "For example: Meet the community leaders"}" aria-label="Task"><button class="btn">Add task</button></form></div>
${ts.length ? next() : ""}`;
  } else if (t.step === 2) {
    const title = esc(ts[0].title);
    head = "Now press Start, then Finish";
    lead = "This is how work is reported in URURI. Each time, the people who follow the project get an email and the dashboard updates by itself.";
    const card = { todo: `<button class="btn small" data-act="practice" data-to="doing">Start</button>`, doing: `<button class="btn small" data-act="practice" data-to="done">Finish</button>`, done: `<div class="meta">Finished just now</div>` };
    body = `<div class="tboard">${["todo", "doing", "done"].map((k) => `<div class="col"><header>${badge(k, TASK_STATUS[k])}</header>${t.practice === k ? `<div class="task pop"><b>${title}</b><div class="meta">${esc(S.me.name)}</div>${card[k]}</div>` : ""}</div>`).join("")}</div>
${t.practice === "done" ? `<div class="tmail pop">${ICONS.mail}<span><b>Email to your team</b><br>Finished: ${title} (${esc(p.name)})</span></div>${next()}` : `<p class="tnote">This is only practice. Your real task stays in To do.</p>`}`;
  } else {
    head = "What result will you count?";
    lead = "Reports need numbers. Choose one result you want to reach, like people trained or wells repaired. You add numbers as the work goes on, and URURI shows how close you are.";
    body = `<form id="tour3" class="tform3"><label>What do you count?<input name="name" required maxlength="160" placeholder="People trained"></label>
<label>Target<input name="target" type="number" min="0" step="any" placeholder="500"></label><label>Counted in<input name="unit" maxlength="40" placeholder="people"></label>
<div class="row"><button class="btn big">Add and open my project →</button><button type="button" class="btn plain big" data-act="tourFinish">Skip this</button></div></form>`;
  }

  document.title = "Welcome · URURI";
  app.innerHTML = `<div class="tour"><header class="thead"><div class="brand">URU<span>RI</span></div>
<ol class="steps">${TOUR.map((label, i) => `<li class="${i < t.step ? "done" : i === t.step ? "on" : ""}"><button data-act="tourGo" data-step="${i}" ${i > maxStep ? "disabled" : ""} ${i === t.step ? 'aria-current="step"' : ""}><i>${i < t.step ? "✓" : i + 1}</i><span>${label}</span></button></li>`).join("")}</ol>
<button class="tskip" data-act="tourClose">Skip the tour</button></header>
<section class="tstep ${t.anim ? "in" : ""}"><h1>${head}</h1><p class="tlead">${lead}</p>${body}</section></div>`;
  t.anim = false;
  $("input", app)?.focus();

  const submit = (id, fn) => {
    const el = $(id, app);
    if (el) el.onsubmit = (e) => {
      e.preventDefault();
      fn(Object.fromEntries(new FormData(el))).catch((err) => toast(err.message));
    };
  };
  submit("#tour0", async (v) => {
    const out = await api("project", { name: v.name, status: "active", start: today, notify: S.me.email });
    Object.assign(t, { pid: out.id, step: 1, anim: true });
    render();
  });
  submit("#tour1", async (v) => {
    await api("task", { projectId: p.id, title: v.title, assigneeId: S.me.id, status: "todo" });
    t.fresh = tasksOf(S.ws, p.id).at(-1)?.id;
    render();
  });
  submit("#tour3", async (v) => {
    await api("indicator", { projectId: p.id, name: v.name, unit: v.unit, target: v.target });
    endTour("Your project is ready.");
  });
}


// ---------- Top bar (on every page): shortcuts, quick add, search, dark mode, notifications ----------
// What the bell shows: my late and coming tasks, and what other people did lately.
function notices() {
  const me = S.me.id;
  const mine = S.ws.tasks.filter((t) => t.assigneeId === me && t.status !== "done" && t.due);
  const late = mine.filter((t) => overdue(t));
  const soon = mine.filter((t) => !overdue(t) && t.due <= addDays(today, 3));
  const news = S.ws.activity.filter((a) => a.by !== me).slice(0, 10);
  return { late, soon, news, unread: late.length + news.filter((a) => a.at > ui.seen).length };
}
function searchResults(text) {
  const q = text.toLowerCase();
  const ps = S.ws.projects.filter((p) => `${p.name} ${p.description}`.toLowerCase().includes(q)).slice(0, 5);
  const ts = S.ws.tasks.filter((t) => t.title.toLowerCase().includes(q)).slice(0, 6);
  if (!ps.length && !ts.length) return `<p class="muted" style="padding:10px">Nothing found for "${esc(text)}".</p>`;
  return `${ps.length ? `<h3>Projects</h3>${ps.map((p) => `<a href="#/project/${p.id}">${ICONS.projects}<span>${esc(p.name)}<small>${PROJECT_STATUS[p.status]}</small></span></a>`).join("")}` : ""}
${ts.length ? `<h3>Tasks</h3>${ts.map((t) => `<a href="#/project/${t.projectId}">${ICONS.tasks}<span>${esc(t.title)}<small>${esc(project(t.projectId)?.name)} · ${TASK_STATUS[t.status]}</small></span></a>`).join("")}` : ""}`;
}
function topBar(title, current) {
  const ongoing = S.ws.projects.filter((p) => p.status === "active").length;
  const n = notices();
  const short = (key, label, icon = key) => `<a class="tool short ${current === key ? "on" : ""}" href="#/${key}" title="${label}" aria-label="${label}">${ICONS[icon]}</a>`;
  const taskLine = (t, word) => `<a href="#/project/${t.projectId}">${ICONS.tasks}<span>${esc(t.title)}<small class="${word === "Was due" ? "late" : ""}">${word} ${esc(niceDate(t.due))} · ${esc(project(t.projectId)?.name)}</small></span></a>`;
  const bell = `<div class="popmenu wide pop"><h3>For you</h3>${n.late.map((t) => taskLine(t, "Was due")).join("")}${n.soon.map((t) => taskLine(t, "Due")).join("") || (n.late.length ? "" : `<p class="muted" style="padding:4px 10px 8px">No tasks are late or due soon.</p>`)}
<h3>From your team</h3>${n.news.map((a) => `<a href="${a.projectId ? `#/project/${a.projectId}` : "#/team"}" class="${a.at > ui.seen ? "new" : ""}">${a.by ? avatar(member(a.by) ?? { name: "?" }, 28) : ICONS.team}<span>${a.by ? `<b>${esc(memberName(S.ws, a.by))}</b> ` : ""}${esc(a.text)}<small>${esc(when(a.at))}</small></span></a>`).join("") || `<p class="muted" style="padding:4px 10px 8px">Nothing from other people yet. Invite your team on the Team page.</p>`}</div>`;
  const dark = ui.theme === "dark";
  return `<div class="top"><h1>${esc(title)}</h1><div class="tools">
<a class="ongoing" href="#/projects" title="Projects that are Active now">${ICONS.projects}Ongoing ${ongoing}</a>
<div class="pop-wrap"><button class="tool" data-act="pop" data-pop="add" title="Add something new" aria-label="Add something new" aria-expanded="${ui.pop === "add"}">${ICONS.plus}</button>
${ui.pop === "add" ? `<div class="popmenu pop"><button class="item" data-act="newProject">${ICONS.projects}New project</button><button class="item" data-act="newTask">${ICONS.tasks}New task</button><a href="#/team">${ICONS.team}Invite someone</a></div>` : ""}</div>
${short("projects", "Projects")}${short("reports", "Reports")}${short("team", "Team")}${short("calendar", "Calendar")}
<div class="pop-wrap gsearch"><label class="search">${ICONS.search}<input type="search" id="gsearch" placeholder="Search projects and tasks…" aria-label="Search projects and tasks" autocomplete="off"></label><div id="gresults" class="popmenu" hidden></div></div>
<button class="tool" data-act="theme" title="${dark ? "Light mode" : "Dark mode"}" aria-label="${dark ? "Light mode" : "Dark mode"}">${dark ? ICONS.sun : ICONS.moon}</button>
<div class="pop-wrap"><button class="tool" data-act="pop" data-pop="bell" title="Notifications" aria-label="Notifications${n.unread ? `, ${n.unread} new` : ""}" aria-expanded="${ui.pop === "bell"}">${ICONS.bell}${n.unread ? `<i class="dot">${n.unread > 9 ? "9+" : n.unread}</i>` : ""}</button>${ui.pop === "bell" ? bell : ""}</div>
</div></div>`;
}
const remember = (key, value) => {
  try {
    localStorage.setItem(key, value);
  } catch {}
};
Object.assign(actions, {
  pop: ({ pop }) => {
    ui.pop = ui.pop === pop ? null : pop;
    render();
    if (ui.pop === "bell") remember("ururi-seen", (ui.seen = new Date().toISOString())); // read from now on
  },
  theme: () => {
    ui.theme = ui.theme === "dark" ? "light" : "dark";
    remember("ururi-theme", ui.theme);
    document.documentElement.dataset.theme = ui.theme;
    render();
  },
});

// ---------- Drawing the page ----------
const icon = (paths) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const ICONS = {
  dashboard: icon('<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>'),
  projects: icon('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'),
  tasks: icon('<rect x="3" y="3" width="18" height="18" rx="2.5"/><path d="m8 12 3 3 5-6"/>'),
  calendar: icon('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
  reports: icon('<path d="M2 20h20M5 20V11M11 20V4M17 20v-7"/>'),
  team: icon('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.5a6.5 6.5 0 0 1 3.5 5.5"/>'),
  logout: icon('<path d="M9 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h4M15 16l4-4-4-4M19 12H9"/>'),
  mail: icon('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>'),
  settings: icon('<path d="M4 6h8M18 6h2M4 12h2M12 12h8M4 18h6M16 18h4"/><circle cx="15" cy="6" r="2.5"/><circle cx="9" cy="12" r="2.5"/><circle cx="13" cy="18" r="2.5"/>'),
  shield: icon('<path d="M12 3 4.5 6v6c0 4.4 3 7.5 7.5 9 4.5-1.5 7.5-4.6 7.5-9V6z"/><path d="m9 12 2.2 2.2L15 10"/>'),
  chevron: icon('<path d="m15 6-6 6 6 6"/>'),
  search: icon('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>'),
  columns: icon('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 4v16"/>'),
  plus: icon('<path d="M12 5v14M5 12h14"/>'),
  moon: icon('<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a7 7 0 1 0 10.5 10.5z"/>'),
  sun: icon('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
  bell: icon('<path d="M6 16v-5a6 6 0 1 1 12 0v5l1.5 2.5h-15z"/><path d="M10 21h4"/>'),
  bin: icon('<path d="M4 7h16M10 3h4a1 1 0 0 1 1 1v3H9V4a1 1 0 0 1 1-1zM6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M10 11v6M14 11v6"/>'),
  fold: icon('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>'),
};
const LOGO = '<img class="logo" src="/logo.png" width="36" height="36" alt="">'; // the URURI logo (public/logo.png)
const NAV = [["dashboard", "Dashboard"], ["projects", "Projects"], ["tasks", "Tasks"], ["calendar", "Calendar"], ["reports", "Reports"], ["team", "Team"]];
function render() {
  const [name = "dashboard", arg] = location.hash.replace(/^#\/?/, "").split("/");
  if (!S) {
    if (["privacy", "contact"].includes(name)) return publicPage(name);
    if (name === "login" || name === "signup") ui.auth = name;
    // No address after the #: the welcome page. An invite link or a deep link goes straight to log-in.
    return name === "" && !joinCode ? welcomePage() : authPage();
  }
  if (ui.tour) return tourPage();
  const page = (pages[name] ?? pages.dashboard)(arg);
  const current = name === "project" ? "projects" : pages[name] ? name : "dashboard";
  document.title = `${page.title} · URURI`;
  const foldLabel = ui.slim ? "Show the menu words" : "Make the menu small";
  app.innerHTML = `<div class="shell ${ui.slim ? "slim" : ""}"><aside class="side"><button class="fold" data-act="slim" title="${foldLabel}" aria-label="${foldLabel}" aria-pressed="${ui.slim}">${ICONS.chevron}</button><div class="brandrow"><a class="brandlink" href="#/dashboard" title="URURI" aria-label="URURI">${S.ws.logo ? `<img class="logo wslogo" src="${esc(S.ws.logo)}" alt="">` : LOGO}<div class="brand">URU<span>RI</span></div></a></div><div class="org lbl">${esc(S.ws.name)}</div>
<nav>${NAV.map(([key, label]) => `<a href="#/${key}" class="${key === current ? "on" : ""}" title="${label}" aria-label="${label}">${ICONS[key]}<span class="lbl">${label}</span></a>`).join("")}</nav>
<div class="who"><button class="mebtn" data-act="menu" title="Your account" aria-label="Your account" aria-haspopup="true" aria-expanded="${Boolean(ui.menu)}">${avatar(S.me, 34)}<span class="lbl"><b>${esc(S.me.name)}</b><small>Your account</small></span></button>
${ui.menu ? `<div class="memenu pop"><div class="mehead">${avatar(S.me, 40)}<span><b>${esc(S.me.name)}</b><small>${esc(S.me.email)}</small></span></div>
<a href="#/settings">${ICONS.settings}Settings</a><a href="#/privacy">${ICONS.shield}Privacy policy</a><a href="#/contact">${ICONS.mail}Contact us</a><button data-act="logout">${ICONS.logout}Log out</button></div>` : ""}</div></aside>
<main>${topBar(page.title, current)}<div class="content ${entering ? "enter" : ""}">${page.back || page.buttons ? `<div class="pagebar noprint">${page.back ?? ""}${page.buttons ?? ""}</div>` : ""}${page.body}</div></main></div>`;
  entering = false;
}

document.addEventListener("click", (e) => {
  if (ui.menu && !e.target.closest(".mebtn")) {
    ui.menu = false;
    $(".memenu")?.remove();
  }
  const el = e.target.closest("[data-act]");
  if (ui.pop && el?.dataset.act !== "pop") {
    ui.pop = null;
    document.querySelectorAll(".top .popmenu.pop").forEach((m) => m.remove());
  }
  if (e.target.id !== "gsearch" && $("#gresults")) $("#gresults").hidden = true;
  if (!el) return;
  // A button inside a clickable card or row wins over the card itself.
  actions[el.dataset.act]?.(el.dataset);
  if (el.tagName !== "A") e.preventDefault();
});
document.addEventListener("change", (e) => {
  if (e.target.id === "photo") return usePhoto(e.target.files[0]);
  if (e.target.id === "wslogo") return useLogo(e.target.files[0]);
  if (e.target.id === "mailAssigned") return run(api("profile", { mailAssigned: e.target.checked }).then(() => toast("Saved.")));
  const key = e.target.dataset?.ui;
  if (!key) return;
  const [a, b] = key.split(".");
  if (b) ui[a][b] = e.target.value;
  else ui[a] = e.target.value;
  render();
});
document.addEventListener("input", (e) => {
  if (e.target.id === "gsearch") {
    const q = e.target.value.trim();
    const box = $("#gresults");
    box.hidden = !q;
    if (q) box.innerHTML = searchResults(q);
    return;
  }
  if (e.target.id !== "search") return;
  const q = e.target.value.trim().toLowerCase();
  for (const card of document.querySelectorAll("[data-name]")) card.hidden = !card.dataset.name.includes(q);
});

// Drag a project to another status, or a task to another column.
document.addEventListener("dragstart", (e) => {
  const el = e.target.closest?.("[data-drag]");
  if (el) e.dataTransfer.setData("text/plain", el.dataset.drag);
});
document.addEventListener("dragover", (e) => {
  const col = e.target.closest?.("[data-drop]");
  if (!col) return;
  e.preventDefault();
  col.classList.add("over");
});
document.addEventListener("dragleave", (e) => e.target.closest?.("[data-drop]")?.classList.remove("over"));
document.addEventListener("drop", (e) => {
  const col = e.target.closest?.("[data-drop]");
  if (!col) return;
  e.preventDefault();
  col.classList.remove("over");
  const [kind, id] = e.dataTransfer.getData("text/plain").split(":");
  const [want, status] = col.dataset.drop.split(":");
  if (kind !== want) return;
  if (kind === "task") {
    if (S.ws.tasks.find((t) => t.id === id)?.status !== status) actions.setTask({ id, status });
  } else {
    const p = project(id);
    if (p && status === "bin") run(api("remove", { type: "project", id }).then(() => toast(`"${p.name}" is in the bin. You can restore it for ${BIN_DAYS} days.`)));
    else if (p && p.status !== status) run(api("project", { ...p, status }));
  }
});

window.addEventListener("hashchange", () => {
  entering = true;
  ui.menu = false;
  ui.pop = null;
  render();
  window.scrollTo(0, 0);
});

// Start: who am I? If the address carries an invite code, find out which team it is for.
try {
  await api("state");
  if (!S && joinCode) ui.joinOrg = (await api("invite", { code: joinCode })).org;
} catch (err) {
  toast(err.message);
}
render();
