# measmanith.com

A shelf of my projects. Each one gets a page with details, screenshots, a
changelog, and files to download or a link to the live thing.

- **Site builder:** [Eleventy](https://www.11ty.dev/) turns the files in `src/` into plain web pages
- **Admin page:** [Decap CMS](https://decapcms.org/) at `measmanith.com/admin`, where you add and edit projects in a form
- **Hosting:** Cloudflare Pages (free), which also runs the admin login (`functions/api/`)
- **Look:** the Measmanith design system: cream paper, charcoal outlines, orange marker

---

## Day to day: adding a project

1. Go to **measmanith.com/admin** and click **Login with GitHub**.
2. Click **+ Project** and fill in the form.
3. **Files:**
   - **Small files (under 25 MB):** use **Upload a file**.
   - **Big files (installers, most `.exe`):** upload them to a **GitHub Release** (see below), then paste the download link into **Link instead of a file**.
   - **A website:** set the type to **web** and paste its address.
   - **Nothing yet:** leave both empty and the button shows **"coming soon"**.
4. New projects start **hidden**. Untick **Hidden (draft)** when it's ready.
5. Click **Publish**. The live site updates about a minute later.

> **Why the 25 MB limit?** Cloudflare Pages won't host a single file bigger than
> 25 MB. GitHub Releases takes files up to 2 GB, for free.

### Putting a big file on GitHub Releases

1. Open the project's repo on github.com → **Releases** → **Draft a new release**.
2. Give it a tag like `v4.1.0`, drag your `.exe` into the box, then click **Publish release**.
3. Right-click the file in the release → **Copy link address**. Paste that link into the admin page.

⚠️ **The repo must be public** for strangers to download from its releases.
`daily-dashboard` is private today. Either make it public, or create a
separate public repo just for downloads (e.g. `measmanith-downloads`).

---

## One-time setup (about 30 minutes)

### 1. Create the GitHub repo and move these files in

1. On github.com, create a new repo called **`measmanith-site`**. Leave it empty: no README, no licence.
2. On your computer:
   ```bash
   git clone https://github.com/SirBiggestFroggest/daily-dashboard.git
   cd daily-dashboard
   git checkout claude/site-coding-897oze
   cp -r measmanith-site ../measmanith-site
   cd ../measmanith-site
   git init -b main
   git add .
   git commit -m "measmanith.com site"
   git remote add origin https://github.com/SirBiggestFroggest/measmanith-site.git
   git push -u origin main
   ```
3. If you use a different repo name, change `repo:` in `src/admin/config.yml`.

### 2. Put the site on Cloudflare Pages

1. In Cloudflare, go to **Workers & Pages** → **Create** → **Pages** → **Connect to Git** → pick `measmanith-site`.
2. Build settings:
   | Setting | Value |
   | --- | --- |
   | Framework preset | None |
   | Build command | `npm run build` |
   | Build output directory | `_site` |
3. Click **Save and Deploy**.
4. Open the new project → **Custom domains** → **Set up a custom domain**, and add `measmanith.com` (then `www.measmanith.com` if you want it). Because the domain is already on Cloudflare, it sets up the DNS for you.

### 3. Turn on the admin login

The admin page logs in with GitHub. GitHub needs to know about your site first.

1. On GitHub, go to **Settings → Developer settings → OAuth Apps → New OAuth App**:
   | Field | Value |
   | --- | --- |
   | Application name | measmanith admin |
   | Homepage URL | `https://measmanith.com` |
   | Authorization callback URL | `https://measmanith.com/api/callback` |
2. Click **Register**. Copy the **Client ID**, then click **Generate a new client secret** and copy that too.
3. In Cloudflare: your Pages project → **Settings → Variables and Secrets** → add these for **Production**:
   | Name | Type | Value |
   | --- | --- | --- |
   | `GITHUB_CLIENT_ID` | Text | the Client ID |
   | `GITHUB_CLIENT_SECRET` | **Secret** | the client secret |
4. **Redeploy** once (Deployments → ⋯ → Retry deployment), so the login helper picks up the new settings.
5. Visit **measmanith.com/admin** and log in.

Only people who can **push to the repo** can save changes, so in practice
that's just you. A stranger who logs in can't change anything.

Optional settings:
- `GITHUB_SCOPE`: set it to `public_repo` if you make `measmanith-site` public (this asks GitHub for less access).
- `ALLOWED_ORIGINS`: extra site addresses allowed to log in, comma-separated (e.g. `https://measmanith.pages.dev`).

---

## Working on the site itself

```bash
npm install
npm start          # preview at http://localhost:8080, reloads as you edit
npm run drafts     # same, but shows hidden projects too
npm run build      # build the finished site into _site/
```

To try the admin page on your computer without logging in:
uncomment `local_backend: true` in `src/admin/config.yml`, run
`npx decap-server` in one terminal and `npm start` in another, then open
`http://localhost:8080/admin/`. **Comment it out again before pushing.**

### What's where

| Path | What it is |
| --- | --- |
| `src/projects/*.md` | One file per project (the admin page writes these) |
| `src/_data/home.json` | Home page text |
| `src/_data/site.json` | Site name, address, GitHub link, contact email |
| `src/disclaimer.md` | The AI disclaimer page |
| `src/uploads/` | Images and files uploaded through the admin page |
| `src/img/` | Images that ship with the site |
| `src/_includes/` | Page templates: `layouts/` and `partials/` |
| `src/css/tokens.css` | Design system tokens (colours, spacing, radii) |
| `src/css/components.css` | Design system components (`mm-btn`, `mm-card`, `mm-tag`…) |
| `src/css/site.css` | Page layout and phone/tablet sizes |
| `src/js/site.js` | Shelf search and filters, screenshot viewer |
| `src/admin/config.yml` | Admin page form fields |
| `functions/api/` | GitHub login for the admin page (Cloudflare Pages Functions) |
| `src/_headers` | Security headers Cloudflare adds to every page |

### Project fields

Every project file starts with a block like this. The admin page fills it in for you.

```yaml
title: daily dashboard          # lowercase
summary: One line for the card.
kind: apps                      # apps | games | tools | websites | other
platform: windows app
version: 4.1.0
status: live                    # live | beta | in progress | archived
updated: 2026-10-03
hidden: false                   # true = draft, not on the site
featured: true                  # shown in the big spot on the home page
ai_used: true                   # adds "ai help: yes" linking to the disclaimer
cover: /img/daily-dashboard.webp
caption: my favourite one       # orange margin note
tags: [productivity]            # extra search words
features: [...]
gallery:   [{ image, caption }]
downloads: [{ label, type, meta, file | url }]
changelog: [{ version, date, notes }]   # newest first
```
