// Marks the section being read in the table of contents.
(() => {
  "use strict";

  const links = [...document.querySelectorAll(".toc a")];
  const headings = links.map((a) => document.getElementById(decodeURIComponent(a.hash.slice(1))));
  let last = -1;

  function follow() {
    // The last section can be too short to reach the line, so it counts at the bottom of the page.
    const atEnd = innerHeight + scrollY >= document.documentElement.scrollHeight - 2;
    const line = innerHeight * (atEnd ? 1 : 0.2);
    // The title counts from the top of the page, even if it starts below the line.
    const current = Math.max(0, headings.findLastIndex((h) => h.getBoundingClientRect().top < line));
    if (current === last) return;
    links[last]?.removeAttribute("aria-current");
    links[current]?.setAttribute("aria-current", "true");
    last = current;
  }

  addEventListener("scroll", follow, { passive: true });
  addEventListener("resize", follow);
  addEventListener("load", follow);
  follow();
})();
