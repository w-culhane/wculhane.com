// How bright things are over the background of the layouts, for both the canvas and the sidebar

export const BACKGROUND = "#0b0b0b";
export const LIT = "#ffc53d"; // as in the SRAM's layout
export const EDGED = 60; // cells that are too many to have edges

// A color at some strength over the background, so that cells never show what is below them
export function mix(color, strength) {
  const parts = (hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  const back = parts(BACKGROUND);
  return `rgb(${parts(color).map((value, i) => Math.round(back[i] + (value - back[i]) * strength)).join(" ")})`;
}
