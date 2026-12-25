// Node ESM loader hook for testing the projects' modules without changing production imports.
import { register } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const rootUrl = pathToFileURL(`${path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")}/`).href;
const hooks = `
  import fs from "node:fs";
  import path from "node:path";
  import { fileURLToPath, pathToFileURL } from "node:url";

  const rootDir = fileURLToPath(${JSON.stringify(rootUrl)});
  const figuresDir = path.join(rootDir, "src/projects/cnn-accelerator/_figures");
  const COLORS_URL = "virtual:cnn-colors.js";
  const SRAM_META_URL = "virtual:sram-meta.js"; // only what the layouts use
  const FILES_URL = "virtual:cnn-files.js"; // without the hashes that assets.py puts in the names

  export async function resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("/js/")) {
      return { url: pathToFileURL(path.join(rootDir, "src", specifier)).href, shortCircuit: true };
    }
    if (
      (specifier === "./cnn-colors.js" && context.parentURL?.includes("/src/projects/cnn-accelerator/")) ||
      (specifier === "../src/projects/cnn-accelerator/cnn-colors.js" && context.parentURL?.includes("/tests/"))
    ) {
      return { url: COLORS_URL, shortCircuit: true };
    }
    if (specifier === "./sram-meta.js") return { url: SRAM_META_URL, shortCircuit: true };
    if (specifier === "./cnn-files.js" && context.parentURL?.includes("/src/projects/cnn-accelerator/")) return { url: FILES_URL, shortCircuit: true };
    return nextResolve(specifier, context);
  }

  export async function load(url, context, nextLoad) {
    if (url === COLORS_URL) {
      const meta = JSON.parse(fs.readFileSync(path.join(figuresDir, "meta.json"), "utf8"));
      const rtlLayout = JSON.parse(fs.readFileSync(path.join(process.env.LAYOUTS, "rtl/layout.json"), "utf8"));
      const parts = Object.fromEntries(
        rtlLayout.parts.map((part) => [part.name, meta.colors[part.name.replace(/\\W+/g, "-")]])
      );
      parts["image RAM"] = meta.colors["image-RAM"];
      const colors = { parts, stages: meta.stages, gates: meta.gates, blocks: meta.blocks, layers: meta.layers, shades: meta.shades };
      return {
        format: "module",
        source: \`export const COLORS = \${JSON.stringify(colors)};\\n\`,
        shortCircuit: true,
      };
    }
    if (url === SRAM_META_URL) {
      const { layerOrder, colors } = JSON.parse(fs.readFileSync(path.join(rootDir, "src/projects/sram/_figures/meta.json"), "utf8"));
      const layerColors = Object.fromEntries(Object.entries(colors.layers).map(([id, { fill, swatch }]) => [id, swatch ?? fill]));
      const values = { LAYER_OF: layerOrder, GATE: layerOrder.indexOf("gate"), LAYER_COLORS: layerColors, KIND: {}, BLOCKS: {}, FINAL_BLOCKS: {} };
      const source = Object.entries(values).map(([name, value]) => \`export const \${name} = \${JSON.stringify(value)};\\n\`).join("");
      return { format: "module", source, shortCircuit: true };
    }
    if (url === FILES_URL) {
      const names = ["cnn-cells.json", "cnn-adders.json", "cnn-states.json", "cnn-rtl.bin", "cnn-hls.bin"];
      const files = Object.fromEntries(names.map((name) => [name, "/projects/cnn-accelerator/" + name]));
      return { format: "module", source: \`export const FILES = \${JSON.stringify(files)};\\n\`, shortCircuit: true };
    }
    return nextLoad(url, context);
  }
`;

register(`data:text/javascript,${encodeURIComponent(hooks)}`);
