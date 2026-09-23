# Daily Dashboard — how to install it

The three `.dc.html` files in this folder are the source. They have been built
into a real Windows program.

## Install

Everything you need is in **`app\release\`**. Double-click:

```
app\release\Daily Dashboard 4.1.0 Setup.exe
```

No administrator prompt. It installs for you only, and puts a shortcut on the
Desktop and in the Start Menu.

Windows will show a blue **"Windows protected your PC"** box the first time,
because the app is not code-signed (that needs a paid certificate). Click
**More info → Run anyway**.

## Installing it on someone else's PC

Send them that same `Setup.exe` — it is one self-contained file that installs
on any Windows 10/11 machine. It needs nothing else: no Node.js, no browser, no
internet connection, no account. It carries both the Intel/AMD and the ARM
build and picks the right one on the target machine.

`app\release\` also holds:

| File | When to use it |
| --- | --- |
| `Daily Dashboard 4.1.0 Setup.exe` (207 MB) | **Default.** Works on any Windows PC. |
| `Daily Dashboard 4.1.0 Setup x64.exe` (107 MB) | Half the size, Intel/AMD only. |
| `Daily Dashboard 4.1.0 Setup arm64.exe` (101 MB) | Half the size, Windows on ARM only. |
| `Daily Dashboard 4.1.0 portable.exe` (107 MB) | No install at all — runs from a USB stick. |
| `SHA256SUMS.txt` | Checksums, to confirm the file arrived intact. |
| `READ ME FIRST.txt` | Plain-text instructions for whoever receives it. |

Send `READ ME FIRST.txt` alongside the installer — it explains the SmartScreen
warning, which most people need told before they hit it.

## Syncing across computers (4.1.0)

Optional and off by default. `Account → Set up Google sync…` connects a Google
account and keeps tasks, journal and settings in step across every machine you
install this on. The app stores one hidden file in that account's Drive
*app-data* folder: it never sees your Drive files, and never touches your email.

**Several people can share one copy.** Each signs in with their own Google
account and gets their own private folder — nobody sees anyone else's tasks, and
one Client ID covers everyone. Separate Windows logins on one PC are already
fully separate. If two Google accounts share one Windows login, the app asks
whether to move the existing data across or start fresh; it never moves data
between accounts on its own.

One manual step is unavoidable: Google requires an OAuth **Client ID** that
belongs to you, created free at `console.cloud.google.com` in about ten minutes.
The setup window lists the exact clicks. Use the **same Client ID and Google
account** on every computer.

Until you sign in, the app makes no network connections at all.

Full detail, including how conflicting edits are merged, is in
[app/README.md](app/README.md).

## What you get

Everything the prototypes did, running offline with no account and no network
access at all — tasks with estimates, reminders and comments, the pomodoro /
countdown / stopwatch timer, brain dump, history with a completion streak,
file-based team sharing, the Personal check-in page, six themes, four fonts,
light/dark, and drag-to-rearrange panels.

**New in 4.0**

- **Priorities.** Each task has a chip you click to cycle high / normal / low.
  The list sorts important things to the top, and high-priority rows are
  colour-flagged.
- **Drag to reorder.** Grab the handle on the left of a row to order tasks by
  hand. Dropping a task into a different priority band gives it that priority,
  so a drag always sticks.
- **A month planner.** The new **Plan** tab (shortcut `P`) is a full calendar.
  Click a day, type, and the task is scheduled for that date; drag it between
  days to reschedule. Anything planned ahead stays out of today's list until its
  day arrives, then appears normally — and shows as overdue if it slips.
- **Filters** (4.0.1). A bar under the add box narrows the list by priority, by
  when the task was added, and by whether to show just today or everything
  including upcoming work. It also sorts by newest or oldest. A permanent
  "Showing 4 of 6" and a CLEAR button mean a filter can never quietly hide work
  from you.
- **An IT ticket log** (4.1.0). A new **IT** button in the header opens a
  ticketing page for the person doing the IT work — there is no intake form, so
  nobody else files tickets into it. IDs come from the date (`21092601`,
  `21092602`…) and reset to `01` each morning. Every ticket keeps an activity
  log; filter by status, date range or search; and **Export to Excel** writes a
  real `.xlsx` with a Tickets sheet and an Activity log sheet.

Your data lives in `%APPDATA%\Daily Dashboard\` and is backed up to a dated
file there automatically. Uninstalling does not delete it.

## Changing the dashboards later

Edit the `.dc.html` files in this folder as before, then:

```bash
cd app
npm start
```

That rebuilds the app around your edits and runs it. `npm run dist` makes a new
installer. Full details in [app/README.md](app/README.md).


