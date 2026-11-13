# URURI

Simple project management and reporting for NGOs and teams: from raw data to clear dashboards and reports.

## Start it

```bash
npm start
```

Then open http://localhost:3300. Create a workspace, then start your first project from a template (or blank).
No packages to install; it only needs Node 20 or newer.

## What works

- **Workspaces and people**: sign up, log in, invite colleagues with a link (Team page). The first person is the owner.
- **Welcome page**: people who are not logged in see a welcome page first, with Log in and Sign up. Invite links go straight to sign-up.
- **Company logo**: the owner can upload the organisation's logo in Settings; it shows in the menu and on reports.
- **First-time tour**: right after creating a workspace, four animated steps (name a project, add tasks, practise Start and Finish, choose a result to count). What you type becomes your real first project.
- **Account**: profile picture, name, email, password, email choices and deleting your account are in Settings (click your picture at the bottom of the menu). Privacy policy and Contact pages are there too, and can be read without logging in.
- **Templates**: a new project can start from a template (Water and sanitation, Training programme, Health outreach, Distribution, Grant application, Event) with its first tasks and indicators already written.
- **Projects**: board (drag between Planning, Active, On hold, Completed) or grid, with dates, donor, budget and spending.
- **Bin**: there is no Cancelled status. A cancelled or deleted project goes to the bin (the bin icon on the Projects page) with its tasks and numbers, can be restored for 30 days, and is then deleted for good.
- **Tasks**: To do → In progress → Done with Start and Finish buttons (or drag). Each has a person and a due date.
- **Indicators**: things you count against a target ("People trained: 270 of 800"). Add a number each time; URURI keeps the total.
- **Dashboard**: what needs attention in plain sentences (overdue, behind target, over budget, gone quiet), progress, results, tasks finished per week.
- **Reports**: for one project or all, for any period. Print or save as PDF, email it, or download the tasks and numbers for Excel.
- **Emails**: when a task starts or finishes (to the addresses set on the project), when someone is given a task, and reports.
- **Calendar**: month view, plus a personal calendar address for Apple Calendar, Google Calendar and Outlook, with a reminder at 9:00 the day before.

## Not connected yet

- **Real email.** Until `RESEND_API_KEY` and `MAIL_FROM` are set in `.env` (see `.env.example`), emails are saved as files in `data/outbox/` instead of being sent. The Team page lists them.
- **Online.** It runs on this computer only. Phones can subscribe to the calendar address only once URURI is online. The code is ready for Vercel with an Upstash Redis database (same setup as Apply World): set `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` and `APP_URL`. This path has not been run against a real database yet.
- No password reset, no weekly summary email, no file attachments.

## Where things are

- `public/shared.js`: progress, "what needs attention" and the report. Used by both the pages and the server.
- `public/app.js`, `style.css`: all the pages.
- `src/api.js`: every action (projects, tasks, indicators, reports, calendar feed).
- `src/store.js`, `src/kv.js`: accounts and data (files in `data/kv/`, or Redis online).
- `src/mail.js`: emails. The project templates are at the end of `public/shared.js`.
