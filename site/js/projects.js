/*
 * The shelf. Every project on the site comes from this list — add, remove or
 * reorder entries here and both the home page and project pages follow.
 *
 * Fields
 *   id        url-safe name, used as project.html?p=<id>
 *   title     lowercase, shown as the card and page title
 *   summary   one line for the card
 *   about     paragraphs for the project page (array of strings)
 *   features  short bullet list (optional)
 *   kind      filter group: "apps", "games", "tools" …
 *   platform  shown on the label sticker ("windows app", "android app", "website")
 *   version   shown on the label sticker
 *   status    "live", "beta" or "" — "live" gets the green tag
 *   updated   free text, e.g. "oct 2026"
 *   image     path under site/, or "" for a lettered placeholder
 *   caption   optional marker note on the project page
 *   downloads list of { type, name, meta, href }
 *             type  "exe", "apk", "zip", "pdf", "web" …  ("web" opens in a new tab)
 *             href  leave "" until the file is hosted — the button shows "coming soon"
 *
 * TODO(owner): entries marked CHECK are filled from the design-system samples,
 * not from real project files. Correct them before going live.
 */
window.PROJECTS = [
  {
    id: "daily-dashboard",
    title: "daily dashboard",
    summary: "A calm desk for the day — tasks, a pomodoro timer, a brain dump and a month planner, all offline.",
    about: [
      "I built this to keep a whole working day on one screen without signing up for anything. It runs as a real Windows program, works with no internet connection, and keeps your data in a folder on your own computer.",
      "Google sync is optional and off by default — switch it on and your tasks, journal and settings follow you between machines."
    ],
    features: [
      "tasks with priorities, estimates, reminders and drag-to-reorder",
      "pomodoro, countdown and stopwatch timer",
      "a month planner — schedule a task for any day",
      "brain dump, history and a completion streak",
      "an IT ticket log that exports to Excel",
      "six themes, four fonts, light and dark"
    ],
    kind: "apps",
    platform: "windows app",
    version: "4.1.0",
    status: "live",
    updated: "oct 2026",
    image: "img/daily-dashboard.webp",
    caption: "my favourite one",
    downloads: [
      { type: "exe", name: "Daily Dashboard 4.1.0 Setup.exe", meta: "207 MB · windows 10/11 · intel, amd and arm", href: "" },
      { type: "exe", name: "Daily Dashboard 4.1.0 portable.exe", meta: "107 MB · no install, runs from a usb stick", href: "" },
      { type: "web", name: "github.com/SirBiggestFroggest/daily-dashboard", meta: "source code", href: "https://github.com/SirBiggestFroggest/daily-dashboard" }
    ]
  },
  {
    // CHECK: sample content from the design system
    id: "clutch-gm",
    title: "clutch gm",
    summary: "A CS2 esports manager — sign players, run the scrims, win the major.",
    about: [
      "A management game about running a CS2 team: build a roster, plan the practice week and take them through to a major."
    ],
    features: [],
    kind: "games",
    platform: "website",
    version: "",
    status: "live",
    updated: "sep 2026",
    image: "",
    caption: "",
    downloads: [
      { type: "web", name: "clutchgm.measmanith.com", meta: "live site", href: "" }
    ]
  },
  {
    // CHECK: sample content from the design system
    id: "adhd-destroyer",
    title: "adhd destroyer",
    summary: "An android app for getting started on the thing you keep putting off.",
    about: [
      "A small android app, still in beta."
    ],
    features: [],
    kind: "apps",
    platform: "android app",
    version: "0.4 beta",
    status: "beta",
    updated: "",
    image: "",
    caption: "still in beta!",
    downloads: [
      { type: "apk", name: "adhd-destroyer-0.4.apk", meta: "14 MB · android 10+", href: "" }
    ]
  }
];
