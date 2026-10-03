/* Renders the shelf (index.html) and a single project (project.html) from
   window.PROJECTS. Everything is built with DOM calls, so project text is
   never parsed as HTML. */
(function () {
  "use strict";

  var projects = window.PROJECTS || [];

  // h("a.mm-btn", { href: "#" }, "label", childNode, …)
  function h(tag, attrs) {
    var parts = tag.split(".");
    var el = document.createElement(parts[0]);
    if (parts.length > 1) el.className = parts.slice(1).join(" ");
    for (var k in attrs || {}) {
      if (attrs[k] === false || attrs[k] == null) continue;
      if (k === "style") el.style.cssText = attrs[k];
      else el.setAttribute(k, attrs[k] === true ? "" : attrs[k]);
    }
    for (var i = 2; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  }
  function append(el, child) {
    if (child == null || child === false) return;
    if (Array.isArray(child)) child.forEach(function (c) { append(el, c); });
    else el.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
  }

  function tag(text, mod) {
    return h("span.mm-tag" + (mod ? ".mm-tag--" + mod : ""), null, text);
  }
  function statusTag(p) {
    if (!p.status) return null;
    return tag(p.status, p.status === "live" ? "sprout" : "tint");
  }
  function typeTags(p) {
    var seen = {};
    return (p.downloads || []).map(function (d) { return d.type; })
      .filter(function (t) { return !seen[t] && (seen[t] = true); })
      .map(function (t) { return tag(t); });
  }
  function shot(p, alt) {
    if (p.image) return h("img", { src: p.image, alt: alt, loading: "lazy" });
    return h("span.placeholder", { "aria-hidden": "true" }, p.title);
  }

  /* ---------- home ---------- */
  function card(p) {
    return h("li", null,
      h("a.mm-card", { href: "project.html?p=" + encodeURIComponent(p.id) },
        h("div.mm-card__img", null, shot(p, "")),
        h("h3.mm-card__title", null, p.title),
        h("p.mm-card__desc", null, p.summary),
        h("div.tags", null, typeTags(p), statusTag(p)),
        h("span.mm-card__meta", null,
          [p.platform, p.version && "v" + p.version.replace(/^v/, ""), p.updated && "updated " + p.updated]
            .filter(Boolean).join(" · "))
      )
    );
  }

  function renderShelf() {
    var shelf = document.getElementById("shelf-list");
    var filters = document.getElementById("filters");
    if (!shelf) return;

    var kinds = ["all"];
    projects.forEach(function (p) { if (p.kind && kinds.indexOf(p.kind) < 0) kinds.push(p.kind); });

    var current = "all";
    try { current = sessionStorage.getItem("mm-filter") || "all"; } catch (e) { /* storage blocked */ }
    if (kinds.indexOf(current) < 0) current = "all";

    function draw() {
      shelf.textContent = "";
      var shown = projects.filter(function (p) { return current === "all" || p.kind === current; });
      shown.forEach(function (p) { shelf.appendChild(card(p)); });
      if (!shown.length) shelf.appendChild(h("li.empty", null, "nothing on this shelf yet."));
      Array.prototype.forEach.call(filters.children, function (b) {
        b.setAttribute("aria-pressed", String(b.dataset.kind === current));
      });
    }

    if (filters && kinds.length > 2) {
      kinds.forEach(function (k) {
        var b = h("button.mm-tag", { type: "button", "data-kind": k }, k);
        b.addEventListener("click", function () {
          current = k;
          try { sessionStorage.setItem("mm-filter", k); } catch (e) { /* ignore */ }
          draw();
        });
        filters.appendChild(b);
      });
    }
    draw();

    var count = document.getElementById("count");
    if (count) count.textContent = projects.length + (projects.length === 1 ? " project" : " projects") + " so far";
  }

  /* ---------- project page ---------- */
  function downloadRow(d) {
    var isWeb = d.type === "web";
    var btn;
    if (!d.href) {
      btn = h("span.mm-btn.mm-btn--sm", { "aria-disabled": "true" }, "coming soon");
    } else if (isWeb) {
      btn = h("a.mm-btn.mm-btn--sm", { href: d.href, target: "_blank", rel: "noopener" }, "open ↗");
    } else {
      btn = h("a.mm-btn.mm-btn--sm", { href: d.href, download: true }, "download");
    }
    return h("div.mm-dl", null,
      tag(d.type),
      h("div.mm-dl__body", null,
        h("span.mm-dl__name", null, d.name),
        d.meta ? h("span.mm-dl__meta", null, d.meta) : null),
      btn);
  }

  function labelRow(k, v, big) {
    if (!v) return null;
    return h("div.mm-label__row", null,
      h("span.mm-label__k", null, k),
      h("span.mm-label__v" + (big ? ".mm-label__v--big" : ""), null, v));
  }

  function renderProject() {
    var root = document.getElementById("project");
    if (!root) return;
    var id = new URLSearchParams(location.search).get("p");
    var p = projects.filter(function (x) { return x.id === id; })[0];

    if (!p) {
      document.title = "not found — measmanith";
      append(root, h("section.section", null,
        h("h1.h-lg", null, "that project isn't on the shelf"),
        h("p.lead", null, "It may have moved. Have a look at everything else instead."),
        h("p", { style: "margin-top:32px" }, h("a.mm-btn", { href: "index.html#shelf" }, "browse projects"))));
      return;
    }

    document.title = p.title + " — measmanith";
    var desc = document.querySelector('meta[name="description"]');
    if (desc) desc.setAttribute("content", p.summary);

    var primary = (p.downloads || []).filter(function (d) { return d.href; })[0];
    var cta = null;
    if (primary) {
      var webCta = primary.type === "web";
      cta = h("div", { style: "margin-top:32px" },
        h("a.mm-btn", webCta
          ? { href: primary.href, target: "_blank", rel: "noopener" }
          : { href: primary.href, download: true },
          webCta ? "open " + (primary.meta === "source code" ? "the source" : "live site") + " ↗" : "download " + primary.type),
        !webCta && primary.meta ? h("p.mm-info", null, primary.meta) : null);
    }

    append(root, [
      h("section.project-hero", null,
        h("div", null,
          h("h1.h-lg", null, p.title),
          h("p.lead", null, p.summary),
          h("div.tags", { style: "margin-top:20px" }, typeTags(p), statusTag(p)),
          cta,
          h("div.mm-label", null,
            labelRow("project", p.title, true),
            labelRow("type", p.platform),
            labelRow("version", p.version),
            labelRow("updated", p.updated))),
        h("div", { style: "position:relative" },
          p.caption ? h("span.mm-caption", { style: "position:absolute;top:-40px;right:8px" }, p.caption) : null,
          h("div.project-hero__shot", null, shot(p, "Screenshot of " + p.title)))),
      h("section.project-body", null,
        h("div", null,
          h("h2.h-md", null, "about it"),
          (p.about || []).map(function (t) { return h("p", null, t); }),
          p.features && p.features.length
            ? [h("h2.h-md", { style: "margin-top:40px" }, "what's inside"),
               h("ul", null, p.features.map(function (f) { return h("li", null, f); }))]
            : null),
        h("div.panel", null,
          h("h2.h-md", null, "files & links"),
          (p.downloads && p.downloads.length)
            ? h("div.downloads", null, p.downloads.map(downloadRow))
            : h("p", null, "nothing to download yet.")))
    ]);
  }

  renderShelf();
  renderProject();

  var year = document.getElementById("year");
  if (year) year.textContent = String(new Date().getFullYear());
})();
