/* Small enhancements on top of the static pages: shelf search + filters,
   and the screenshot viewer. Pages work without this file. */
(function () {
  "use strict";

  /* ---------- shelf search + filters ---------- */
  var list = document.getElementById("shelf-list");
  var toolbar = document.getElementById("toolbar");
  if (list && toolbar) {
    var cards = Array.prototype.slice.call(list.children);
    var input = document.getElementById("search");
    var count = document.getElementById("count");
    var none = document.getElementById("no-results");
    var chips = Array.prototype.slice.call(toolbar.querySelectorAll("[data-kind]"));
    var kind = "all";

    toolbar.hidden = cards.length < 2; // nothing to search on a one-item shelf

    var apply = function () {
      var words = input.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
      var shown = 0;
      cards.forEach(function (li) {
        var text = li.getAttribute("data-text") || "";
        var ok = (kind === "all" || li.getAttribute("data-kind") === kind) &&
          words.every(function (w) { return text.indexOf(w) !== -1; });
        li.hidden = !ok;
        if (ok) shown++;
      });
      chips.forEach(function (c) { c.setAttribute("aria-pressed", String(c.getAttribute("data-kind") === kind)); });
      var filtered = shown !== cards.length;
      count.textContent = filtered ? "showing " + shown + " of " + cards.length : "";
      none.hidden = shown !== 0;
      try {
        var url = new URL(location.href);
        if (input.value.trim()) url.searchParams.set("q", input.value.trim()); else url.searchParams.delete("q");
        if (kind !== "all") url.searchParams.set("kind", kind); else url.searchParams.delete("kind");
        history.replaceState(null, "", url);
      } catch (e) { /* old browser: skip the shareable url */ }
    };

    var params = new URLSearchParams(location.search);
    input.value = params.get("q") || "";
    var k = params.get("kind");
    if (k && chips.some(function (c) { return c.getAttribute("data-kind") === k; })) kind = k;

    input.addEventListener("input", apply);
    chips.forEach(function (c) {
      c.addEventListener("click", function () { kind = c.getAttribute("data-kind"); apply(); });
    });
    document.getElementById("clear-search").addEventListener("click", function () {
      input.value = ""; kind = "all"; apply(); input.focus();
    });
    // "/" jumps to search, like most sites
    document.addEventListener("keydown", function (e) {
      if (e.key === "/" && !toolbar.hidden && document.activeElement.tagName !== "INPUT" && document.activeElement.tagName !== "TEXTAREA") {
        e.preventDefault(); input.focus();
      }
    });
    apply();
  }

  /* ---------- screenshot viewer ---------- */
  var box = document.getElementById("lightbox");
  if (box && typeof box.showModal === "function") {
    var thumbs = Array.prototype.slice.call(document.querySelectorAll(".gallery__thumb"));
    var img = document.getElementById("lightbox-img");
    var cap = document.getElementById("lightbox-cap");
    var counter = document.getElementById("lightbox-count");
    var at = 0;
    var opener = null;

    var show = function (i) {
      at = (i + thumbs.length) % thumbs.length;
      var t = thumbs[at];
      img.src = t.getAttribute("data-full");
      img.alt = t.getAttribute("data-caption") || "Screenshot " + (at + 1);
      cap.textContent = t.getAttribute("data-caption") || "";
      counter.textContent = (at + 1) + " of " + thumbs.length;
    };

    box.querySelectorAll("[data-step]").forEach(function (b) {
      b.hidden = thumbs.length < 2;
      b.addEventListener("click", function () { show(at + Number(b.getAttribute("data-step"))); });
    });
    counter.hidden = thumbs.length < 2;
    box.querySelector("[data-close]").addEventListener("click", function () { box.close(); });
    box.addEventListener("click", function (e) { if (e.target === box) box.close(); }); // click the backdrop
    box.addEventListener("keydown", function (e) {
      if (e.key === "ArrowRight") show(at + 1);
      if (e.key === "ArrowLeft") show(at - 1);
    });
    box.addEventListener("close", function () { if (opener) opener.focus(); });

    thumbs.forEach(function (t, i) {
      t.addEventListener("click", function () { opener = t; show(i); box.showModal(); });
    });
  } else if (box) {
    // No <dialog> support: thumbnails just open the image.
    document.querySelectorAll(".gallery__thumb").forEach(function (t) {
      t.addEventListener("click", function () { location.href = t.getAttribute("data-full"); });
    });
  }
})();
