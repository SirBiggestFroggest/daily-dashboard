# Daily Dashboard — desktop app

A real Windows program built from the three `.dc.html` pages in the folder
above. Tasks with priorities, a month planner, a pomodoro timer, a brain dump,
history, team share files, a personal check-in page and an IT ticket log — all
of it running locally, with no internet connection and no account.

---

## Install it

`release/` is the folder to hand over. The default file is:

```
release\Daily Dashboard 4.1.0 Setup.exe
```

Double-click it. It installs for the current user (no administrator prompt),
lets you pick the folder, and creates a Desktop and Start Menu shortcut. That
one file installs on **any** Windows 10/11 machine — it carries both the
Intel/AMD and the ARM build — and it depends on nothing else: no Node.js, no
browser, no internet connection.

Windows SmartScreen will show a blue "Windows protected your PC" box, because
the app is not code-signed — signing needs a paid certificate. Click **More
info → Run anyway**.

`release/` also holds half-size per-architecture installers (`Setup x64.exe`,
`Setup arm64.exe`), a `portable.exe` that runs without installing at all,
`SHA256SUMS.txt`, and a plain-text `READ ME FIRST.txt` written for whoever
receives the file rather than for you.

---

## Use it

| Key | Does |
| --- | --- |
| `Space` | start / pause the timer |
| `N` | jump to the new-task box |
| `B` | jump to the brain dump |
| `F` | focus mode on / off |
| `P` | month planner on / off |
| `H` | history on / off |
| `E` | export the text archive |
| `,` | appearance & layout settings |
| `Esc` | leave focus mode or the current field |
| `Ctrl` + `1` / `2` / `3` | Dashboard / Personal / IT tickets |
| `Ctrl` + `S` | back up my data now |
| `Ctrl` + `Shift` + `S` | sync with Google now |

Panels can be dragged by their grip handle to swap places. Six themes, four
type choices, and light / dark / auto live behind the gear icon.

### Priority and ordering

Every task has a priority chip you click to cycle: **!** high, **·** normal,
**↓** low. The list sorts high → normal → low, and high-priority rows get a
warning-coloured rail so they stand out at a glance.

Within a band, drag the grip on the left of a row to order tasks by hand. An
insertion line shows where the task will land. **Dropping a task into a
different band gives it that band's priority** — otherwise dragging a normal
task above your important ones would silently spring back.

"PICK FOR ME" prefers whatever is overdue, and among those, whatever you marked
important.

### The month planner

The **Plan** tab is a month calendar. Click a day to select it, type in the bar
above the grid, and the task is created for that date. Drag a task chip from one
day to another to reschedule it. Today is circled; the arrows and **Today** move
between months.

Planning works off a task's *effective date*: its due date if you scheduled it
ahead, otherwise the day you wrote it down. So something planned for next week
stays out of today's list until its day arrives, then shows up normally — and if
it slips, it lands in "Still pending from before". Tab badges count only what
that tab actually shows, and the Plan badge counts what is scheduled ahead.

A day cell shows two tasks; the badge in its corner gives the real total and
hovering the day lists everything on it.

### Filtering the list

A bar under the add box narrows what the list shows:

- **SHOW** — `Today` (today plus anything overdue, the default) or
  `All + upcoming`, which adds an **UPCOMING** section for work scheduled ahead.
- **PRIORITY** — `Any`, `! High`, `Normal` or `↓ Low`.
- **Added** — any time, added today, last 7 days, last 30 days.
- **Sort** — priority then your manual order (the default), newest first, or
  oldest first.

`Showing 4 of 6` is always visible, and hovering it says exactly what is hidden
and why. **CLEAR** appears as soon as anything is filtering. Both exist because
the real risk with filters is not noticing one is on and assuming work has
vanished — for the same reason, an empty list caused by a filter says
*"Nothing matches these filters"* rather than the usual empty-day message, and
the tab badges keep counting real tasks rather than filtered ones.

Drag-to-reorder switches off while the list is filtered or sorted by date,
since the order on screen is not the manual one — the grip dims and explains
why. Reordering is also confined to a single section, because the boundary
between today, overdue and upcoming is set by the date, not by hand.

**SHOW** and **Sort** persist between launches; **PRIORITY** and **Added** reset
each time, so a filter set last week can never quietly hide today's work.

---

## The IT ticket log

A third page, reached from the **IT** button in the dashboard header or
`Ctrl`+`3`. It is a log for the person doing the IT work — there is no intake
form anywhere, and no way for anyone else to file a ticket. "Reported by" is
just a field you fill in.

**Ticket IDs** are generated from the date: `21092601`, `21092602` — day, month,
year, then a counter that resets to `01` each morning. The form shows the ID
before you commit to it. The counter is stored rather than derived from the
tickets that exist, so deleting a ticket never hands its number to the next one,
and past 99 in a day it grows a digit instead of colliding.

**The activity log** is the point of the page. Creating a ticket writes its
first entry, status changes write their own, and you add entries as you work, so
the record maintains itself rather than relying on you to remember.

**Filtering** is by status, by date (today, yesterday, last 7/30 days, this
month, all time, or a custom from–to range), and by a search across ID, issue,
person and details.

**Export to Excel** writes a real `.xlsx` with two sheets — *Tickets*, one row
each with every field, and *Activity log*, one row per entry keyed by ticket ID
so it can be pivoted. The workbook is built by [`src/xlsx.js`](src/xlsx.js),
a small ZIP/XML writer using only Node's own zlib; no dependency was added to an
app whose point is running offline from files we control. `npm run test:xlsx`
unzips the output, checks every CRC, and confirms the values land in the right
cells.

Tickets sync with everything else. They are stored keyed by ID, which is what
lets two machines merge a ticket field by field *and* keep every log entry from
both — the one place in the app where losing an entry would matter most. The
per-day ID counter merges by taking the higher value rather than the later one,
so an ID issued on one machine can never be issued again on another.

---

## Syncing across computers (optional)

Off by default. Until you connect an account the app makes no network requests
at all — the pages carry a Content-Security-Policy that permits local files
only, and that stays true even when sync is on, because every Google request is
made by the main process, never by the pages.

**What it is.** You sign in with a Google account, and the app keeps one hidden
file in that account's Drive **app-data folder** — a private per-app area that
does not appear in your Drive, does not touch your files, and cannot be read by
anything else. The permission is `drive.appdata`, which Google classifies as
*non-sensitive*, so it needs no verification review. The app never requests any
Gmail scope; "sign in with Gmail" here means the Google account that address
belongs to.

**Setting it up.** `Account → Set up Google sync…` has the steps in the window.
Briefly:

1. Create a free project at `console.cloud.google.com` and enable the Drive API.
2. Configure the OAuth consent screen (**External**), add the
   `.../auth/drive.appdata` scope, and set publishing status to **Production**.
3. Create an **OAuth client ID** of type **Desktop app**, and paste the Client ID
   into the setup window.
4. `Account → Sign in with Google`.

Repeat steps 3–4 on your other computers with the **same Client ID and the same
Google account**.

> Leave the consent screen on **Testing** and Google expires refresh tokens after
> 7 days, so you would have to sign in again weekly on every device.
> **Production** has no such limit, and with only this non-sensitive scope it
> needs no verification.

The Client ID cannot be generated by the app — Google requires that it belong to
whoever runs it. That is the one manual step.

**How merging works.** The pages store everything in two localStorage blobs and
have no per-row "last edited" field, so [`src/merge.js`](app/src/merge.js) derives
one: it remembers the exact content it last saw for every addressable path and
stamps whatever changed. Each task, note, journal day field and setting is then
merged individually:

- Different rows edited on different machines: both survive.
- The same row edited on both: the later edit wins.
- A deleted row stays deleted unless it was edited *after* the delete.
- The daily journal merges field by field, so logging food on one machine does
  not discard the mood set on another.

Sync runs on sign-in, on page load, every two minutes, when the window loses
focus, and on quit. **Incoming changes never interrupt you**: applying them
requires reloading the page, so if a timer is running or you are mid-sentence,
they wait behind a "Refresh" button instead.

`npm run test:merge` covers all of the above, including the cases that lose data
when they are wrong.

**Several people.** Each signs in with their own Google account and gets their
own private `appDataFolder` — nobody can see anyone else's tasks. One Client ID
covers any number of people; you do not need one per person.

On a single computer, everything is stored per Windows user under `%APPDATA%`,
so separate Windows logins are already fully separate, saved sign-ins included
(`safeStorage` encrypts them per Windows account).

If two Google accounts share **one** Windows login, the app records which
account the data on that computer belongs to — a claim that deliberately
survives sign-out — and the first time a different account signs in, it asks:

- **Move it across** — the existing data joins the new account and uploads.
- **Start fresh** — the machine loads the new account's data instead. The
  existing data is written to `backups/` first, and the previous account's Drive
  copy is untouched.
- **Cancel** — signs back out, nothing changed.

It never moves data between accounts on its own. The decision table is
[`src/account-policy.js`](app/src/account-policy.js); `npm test` covers all four
outcomes plus the backup.

**Turning it off.** `Account → Sign out` leaves both copies alone.
`Account → Stop syncing and delete the cloud copy…` removes the Drive file too.

## Where your data lives

Everything is on your machine, in your Windows user profile:

```
%APPDATA%\Daily Dashboard\
```

(that is `C:\Users\<you>\AppData\Roaming\Daily Dashboard`)

- Tasks, notes, settings — the app's local storage, inside that folder.
- `backups\latest.json` — a snapshot, rewritten whenever something changes.
- `backups\backup-YYYY-MM-DD.json` — one file per day, last 30 days kept.

Backups happen on their own: a few seconds after launch, every five minutes,
whenever you switch pages, and whenever the window loses focus. **Help → Where
my data lives** shows the exact paths, and **File → Open backups folder** takes
you there.

Uninstalling does **not** delete this folder. Nothing is ever uploaded — the
pages carry a Content-Security-Policy that permits local files only, so the app
physically cannot reach the network.

### Getting data back

Both pages have their own Export / Restore buttons (Dashboard: History tab;
Personal: the I/O row). Restore merges and skips duplicates, so importing the
same file twice is safe.

The automatic backups use a different shape from the app's own export files.
To restore one, open `backups\latest.json`, copy the text inside
`"dailyDashboard.v2"`, and save it as its own `.json` file — that is a valid
Restore file.

---

## Build it yourself

Needs [Node.js](https://nodejs.org) 20 or newer.

```bash
cd app
npm install
node node_modules/electron/install.js   # npm 11 skips this postinstall
npm run assets                          # one time, needs internet
npm start                               # run it
npm test                                # 31 checks against the real UI
npm run dist                            # build the installer + portable exe
```

`npm run assets` is the only step that touches the network. It downloads React
18.3.1 (verifying the same integrity hashes `support.js` uses) and the six
Google Fonts families into `src/vendor/`, and it draws `build/icon.ico`. After
that the whole project builds offline.

### How it fits together

```
app/
  src/
    main.js           Electron main process — window, menus, downloads
    preload.js        the only bridge the pages get (snapshot, backup, sync)
    backup.js         on-disk backups, shared by the app and the tests
    config.js         where the Google Client ID comes from
    auth.js           OAuth 2.0 loopback + PKCE sign-in, tokens via safeStorage
    drive.js          minimal Drive client, scoped to appDataFolder
    merge.js          the sync merge engine (pure, no Electron, no network)
    account-policy.js what to do when a different account signs in (pure)
    sync.js           orchestration: read page -> merge -> write both sides
    sync-overlay.js   the in-page status pill
    setup.html/.js    the "paste your Client ID" window
    renderer/         GENERATED — do not edit, rebuilt from the sources above
    vendor/           GENERATED — React and the fonts, fetched once
  tools/
    fetch-vendor.js   downloads React + fonts            (npm run assets)
    make-icon.js      draws the app icon from scratch    (npm run assets)
    build-renderer.js patches the pages for offline use  (npm run prepare-renderer)
    merge-test.js     31 merge + account cases           (npm run test:merge)
    smoke-test.js     boots both pages and drives them   (npm test)
    make-release.js   gathers release/ with checksums    (end of npm run dist)
  build/icon.ico      installer and executable icon
  dist/               electron-builder's raw output
  release/            what you actually hand to someone else
```

**The two `.dc.html` files one folder up are the source of truth.** Edit them
there and run `npm run prepare-renderer` (or just `npm start`, which runs it
first). `build-renderer.js` copies them into `src/renderer/` and applies three
changes:

1. React and React DOM load from `vendor/react/` instead of unpkg.
2. The Google Fonts `<link>`s are removed; the vendored stylesheet loads from
   `<head>` instead, early enough that type never flashes.
3. A Content-Security-Policy meta tag is added that allows local files only.

Nothing else about the pages is touched — the component logic is exactly what
you wrote.

---

## If something goes wrong

**The window is blank, or the type looks wrong.** The vendored assets are
missing. Run `npm run assets` then `npm run prepare-renderer`.

**"The dashboard pages are missing from this build."** Same cause — run
`npm run prepare-renderer`.

**`npm install` finishes but `npm start` says electron is not installed.**
npm 11 blocks install scripts by default, so Electron never unpacked its
binary. Run `node node_modules/electron/install.js`.

**A second window will not open.** By design: the app is single-instance.
Launching it again focuses the window you already have.

