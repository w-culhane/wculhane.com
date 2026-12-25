// Helpers shared by the figures

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export const hexInt = (color) => Number.parseInt(color.slice(1), 16);

export const rgb = (color) => (
  color[0] === "#"
    ? [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16))
    : color.match(/\d+/g).map(Number)
);

export function el(tag, props, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

export function svg(tag, attrs, ...children) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
}

// Run action once any of nodes is nearly in view.
export function whenNear(nodes, action, rootMargin = "600px") {
  if (typeof IntersectionObserver !== "function") {
    action();
    return;
  }
  const observer = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) return;
    observer.disconnect();
    action();
  }, { rootMargin });
  for (const node of Array.isArray(nodes) ? nodes : [nodes]) observer.observe(node);
}
