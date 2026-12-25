// Track which heading or section entry is active as the page scrolls.
export function observeActiveHeading(items, getElement, onChange, { includeBottom = true, onLoad = false } = {}) {
  let last = -1;
  const update = () => {
    const atEnd = includeBottom && innerHeight + scrollY >= document.documentElement.scrollHeight - 2;
    const line = innerHeight * (atEnd ? 1 : 0.2);
    const index = items.findLastIndex((item) => getElement(item).getBoundingClientRect().top < line);
    if (index === last) return;
    onChange(index, last);
    last = index;
  };
  addEventListener("scroll", update, { passive: true });
  addEventListener("resize", update);
  if (onLoad) addEventListener("load", update);
  update();
  return {
    update,
    destroy() {
      removeEventListener("scroll", update);
      removeEventListener("resize", update);
      if (onLoad) removeEventListener("load", update);
    },
  };
}
