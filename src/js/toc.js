// Marks the section being read in the table of contents.
import { observeActiveHeading } from "./scroll-spy.js";

const links = [...document.querySelectorAll(".toc a")];
const headings = links.map((a) => document.getElementById(decodeURIComponent(a.hash.slice(1))));

observeActiveHeading(
  headings,
  (h) => h,
  (index, prev) => {
    const current = Math.max(0, index);
    links[prev]?.removeAttribute("aria-current");
    links[current]?.setAttribute("aria-current", "true");
  },
  { onLoad: true },
);
