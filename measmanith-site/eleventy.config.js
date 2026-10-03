import markdownIt from "markdown-it";

const md = markdownIt({ html: false, linkify: true, typographer: true });

// `npm run drafts` previews hidden projects locally. Never set this on the live site.
const SHOW_DRAFTS = process.env.SHOW_DRAFTS === "1";

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function toDate(value) {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return isNaN(d) ? null : d;
}

export default function (eleventyConfig) {
  // Files copied as-is. The admin page and uploads come from the CMS.
  eleventyConfig.addPassthroughCopy({
    "src/css": "css",
    "src/js": "js",
    "src/img": "img",
    "src/uploads": "uploads",
    "src/admin": "admin",
    "src/_headers": "_headers",
    "src/robots.txt": "robots.txt",
  });

  // The admin page is copied as-is, never run as a template.
  eleventyConfig.ignores.add("src/admin/**");

  // Every project the CMS creates lives in src/projects/. Hidden ones are
  // kept out of the shelf, the sitemap and the build.
  eleventyConfig.addCollection("projects", (api) =>
    api
      .getFilteredByGlob("src/projects/*.md")
      .filter((p) => SHOW_DRAFTS || !p.data.hidden)
      .sort((a, b) => {
        const fa = a.data.featured ? 1 : 0;
        const fb = b.data.featured ? 1 : 0;
        if (fa !== fb) return fb - fa;
        return (toDate(b.data.updated) || 0) - (toDate(a.data.updated) || 0);
      })
  );

  eleventyConfig.addGlobalData("year", () => new Date().getUTCFullYear());

  // "oct 2026"
  eleventyConfig.addFilter("monthYear", (value) => {
    const d = toDate(value);
    return d ? `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}` : "";
  });
  // "3 oct 2026"
  eleventyConfig.addFilter("shortDate", (value) => {
    const d = toDate(value);
    return d ? `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}` : "";
  });
  eleventyConfig.addFilter("isoDate", (value) => {
    const d = toDate(value);
    return d ? d.toISOString().slice(0, 10) : "";
  });
  eleventyConfig.addFilter("markdown", (text) => (text ? md.render(String(text)) : ""));

  // A download is either a file uploaded through the CMS or an outside link.
  eleventyConfig.addFilter("downloadHref", (d) => (d && (d.file || d.url)) || "");

  // First download that actually has somewhere to go.
  eleventyConfig.addFilter("primaryDownload", (downloads) =>
    (downloads || []).find((d) => d && (d.file || d.url)) || null
  );

  // "windows app · v4.1.0 · updated oct 2026"
  eleventyConfig.addFilter("metaLine", (p) => {
    const bits = [];
    if (p.platform) bits.push(p.platform);
    if (p.version) bits.push("v" + String(p.version).replace(/^v/i, ""));
    const d = toDate(p.updated);
    if (d) bits.push(`updated ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`);
    return bits.join(" · ");
  });

  // Distinct file types for a project's tag row: ["exe", "web"].
  eleventyConfig.addFilter("fileTypes", (downloads) => {
    const seen = new Set();
    for (const d of downloads || []) if (d && d.type) seen.add(String(d.type).toLowerCase());
    return [...seen];
  });

  // Kinds used across the shelf, for the filter chips.
  eleventyConfig.addFilter("kinds", (projects) => {
    const seen = new Set();
    for (const p of projects || []) if (p.data.kind) seen.add(p.data.kind);
    return [...seen];
  });

  eleventyConfig.addFilter("absoluteUrl", (path, base) => {
    try { return new URL(path, base).href; } catch { return path; }
  });

  return {
    dir: { input: "src", output: "_site", includes: "_includes", data: "_data" },
    // Text typed into the CMS is plain markdown; never run it as a template.
    markdownTemplateEngine: false,
    htmlTemplateEngine: "njk",
  };
}
