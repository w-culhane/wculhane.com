// How bright things are over the background of the layouts, for both the canvas and the sidebar
import { rgb } from "/js/dom.js";
import { COLORS } from "./cnn-colors.js";

export const BACKGROUND = COLORS.shades.background;
export const LIT = "#ffc53d"; // as in the SRAM's layout
export const EDGED = 60; // cells that are too many to have edges

// A color at some strength over the background, so that cells never show what is below them
export function mix(color, strength) {
  const back = rgb(BACKGROUND);
  return `rgb(${rgb(color).map((value, i) => Math.round(back[i] + (value - back[i]) * strength)).join(" ")})`;
}
