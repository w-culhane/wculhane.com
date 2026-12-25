// A compass for the 3D views, which is a small dial under a glass dome at the same angle as the scene
import { el, svg } from "/js/dom.js";

const RADIUS = 13; // of the dial and dome
const THICK = 4;
const [LONG, WIDE, HIGH] = [11, 4, 4]; // the needle, which is raised in the middle

// Where the parts of the compass are for a yaw and pitch in radians, with y down
export function compassAt(yaw, pitch) {
  const [sy, cy, sp, cp] = [Math.sin(yaw), Math.cos(yaw), Math.sin(pitch), Math.cos(pitch)];
  // x is east, y is north, and z is up, as in stack3d's camera.
  const place = (x, y, z) => [cy * x + sy * y, (sy * x - cy * y) * sp - z * cp];
  const middle = place(0, 0, HIGH);
  const facets = [["north", 1, -1], ["north", 1, 1], ["south", -1, -1], ["south", -1, 1]].map(([half, way, side]) => {
    const points = [middle, place(0, way * LONG, 0), place(side * WIDE, 0, 0)];
    const [[a, b], [c, d], [e, f]] = points;
    const area = ((c - a) * (f - b) - (e - a) * (d - b)) * way * side;
    return { half, isDark: side > 0, isSeen: area > 0, points };
  });
  return { tall: RADIUS * sp, drop: THICK * cp, facets };
}

// The button, and turn(yaw, pitch) to update it
export function createCompass(label) {
  const rim = svg("path", { class: "rim" });
  const face = svg("ellipse", { class: "face", rx: RADIUS });
  const facets = Array.from({ length: 4 }, () => svg("path", {}));
  const dome = svg("path", { class: "dome" });
  const dial = svg("svg", { viewBox: "-16 -15 32 32", "aria-hidden": "true" }, rim, face, ...facets, dome);
  const button = el("button", { type: "button", className: "compass-3d" }, dial);
  button.setAttribute("aria-label", label);
  const turn = (yaw, pitch) => {
    const at = compassAt(yaw, pitch);
    const n = (value) => value.toFixed(2);
    face.setAttribute("ry", n(at.tall));
    rim.setAttribute("d", `M${-RADIUS} 0A${RADIUS} ${n(at.tall)} 0 0 1 ${RADIUS} 0V${n(at.drop)}A${RADIUS} ${n(at.tall)} 0 0 1 ${-RADIUS} ${n(at.drop)}Z`);
    dome.setAttribute("d", `M${-RADIUS} 0A${RADIUS} ${RADIUS} 0 0 1 ${RADIUS} 0A${RADIUS} ${n(at.tall)} 0 0 1 ${-RADIUS} 0Z`);
    at.facets.forEach(({ half, isDark, isSeen, points }, i) => {
      facets[i].setAttribute("class", `${half}${isDark ? " dark" : ""}`);
      facets[i].setAttribute("d", isSeen ? `M${points.map((point) => point.map(n).join(" ")).join("L")}Z` : "");
    });
  };
  return { button, turn };
}
