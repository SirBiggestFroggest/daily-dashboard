# measmanith — the website

A static project-shelf site built from the **Measmanith** design system
(cream paper, charcoal strokes, marker-orange accents).
No build step, no framework — plain HTML, CSS and JavaScript.

## Files

| File | What it is |
| --- | --- |
| `index.html` | Home: hero, the shelf (project grid with filters), about, footer |
| `project.html` | One project page, picked by `?p=<id>` |
| `js/projects.js` | **The only file you edit to add or change projects** |
| `js/site.js` | Draws the shelf and project pages from `projects.js` |
| `css/tokens.css` | Design-system tokens (colours, spacing, radii…) |
| `css/components.css` | Design-system components (`mm-btn`, `mm-card`, `mm-tag`…) |
| `css/site.css` | Page layout and the phone/tablet breakpoints |
| `img/` | Project screenshots |

## Preview it

```bash
cd site
python3 -m http.server 8000
# open http://localhost:8000
```

## Add a project

1. Put a screenshot in `img/` (16:10 looks best).
2. Copy an entry in `js/projects.js` and fill it in.
3. Leave a download's `href` as `""` until the file is hosted — the button
   shows "coming soon" instead of a broken link.

## Put it online

Any static host works. With GitHub Pages: push the `site/` folder to a
branch and point Pages at it, or copy its contents into a `docs/` folder on
`main`.
