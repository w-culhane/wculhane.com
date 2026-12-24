// The registers that hold pixels or kernels, as grids with a square for each value
import { HLS } from "./cnn-registers.js";

const SMALL = 32; // pixels in a row of the image in the HLS version

// How to find the value and bit that a register holds from its name: [pattern, (numbers) => [panel, row, column, bit]]
const rowsAndColumns = (name) => [new RegExp(`${name}\\[(\\d+)\\]\\[(\\d+)\\]\\[(\\d+)\\]$`), ([row, column, bit]) => [0, row, column, bit]];
const line = (name) => [new RegExp(`${name}\\[(\\d+)\\]\\[(\\d+)\\]$`), ([column, bit]) => [0, 0, column, bit]];
const inLine = (n) => [0, 0, n >> 3, n & 7];

// say is for under the grid and name is for the path.
const inRows = { say: (row, column) => `Row ${row + 1}, column ${column + 1}`, name: (row, column) => `row ${row + 1}, column ${column + 1}` };
const inRow = { say: (_, column) => `Column ${column + 1}`, name: (_, column) => `column ${column + 1}` };
const nth = { say: (_, column) => `Pixel ${column + 1}`, name: (_, column) => `pixel ${column + 1}` };
const buffer = (name) => ({ panels: [{ rows: 5, columns: 8 }], total: "5 rows of 8 pixels", places: [rowsAndColumns(name)], ...inRows });
const kernel = (name) => ({ panels: [{ rows: 4, columns: 4 }], total: "4 rows of 4 values", places: [rowsAndColumns(name)], ...inRows });
const imageRow = (name) => ({ panels: [{ rows: 1, columns: SMALL, ticks: [1, 8, 16, 24, 32] }], total: "32 pixels", places: [[new RegExp(`^${name}\\[(\\d+)\\]$`), ([n]) => inLine(n)]], ...inRow });

// By the blocks in cnn-layout-text.js. A panel can have a title, and across is how many
// squares have to fit beside each other if that isn't only the widest panel. With one(), a click goes to
// one of the copies first, which has its own grid. Rows and
// columns are numbered unless a panel is plain or has its own labels.
const GRIDS = {
  rtl: {
    "image rows": {
      "load-buffer": buffer("load_buffer"),
      "waiting-buffer": buffer("intermediate_buffer"),
      "working-buffer": buffer("working_buffer"),
      "convolver-inputs": {
        panels: [{ rows: 8, columns: 4, labels: Array.from({ length: 8 }, (_, i) => `convolver ${i + 1}`), headers: ["1", "2", "3", "4"] }],
        total: "4 pixels for each of the 8 convolvers",
        places: [rowsAndColumns("conv_data")],
        say: (row, column) => `Pixel ${column + 1} for convolver ${row + 1}`,
        name: (row, column) => `pixel ${column + 1} for convolver ${row + 1}`,
      },
    },
    output: {
      "pixel-buffer": { panels: [{ rows: 1, columns: 16 }], total: "16 pixels", places: [line("out_buffer")], ...nth },
      snapshot: { panels: [{ rows: 1, columns: 8 }], total: "8 pixels", places: [line("output_snapshot")], ...nth },
    },
    kernels: {
      kernel: kernel("kernel"),
      "kernel-copy": kernel("kernel_r"),
      "kernel-row": { panels: [{ rows: 1, columns: 4 }], total: "4 values", places: [[/multiplicands\[(\d+)\]\[1\]\[(\d+)\]$/, ([column, bit]) => [0, 0, column, bit]]], ...inRow },
    },
  },
  hls: {
    "image rows": {
      "row-reg-1": imageRow("rowbuf_sva"),
      "row-reg-2": imageRow("rowbuf2_sva"),
      band: {
        panels: [{ rows: 5, columns: SMALL, title: "band", ticks: [1, 8, 16, 24, 32] }, { rows: 5, columns: 5, title: "window for the convolvers" }],
        places: [
          [/^band_(\d)_sva_dfm_7\[(\d+)\]$/, ([row, n]) => [0, row, n >> 3, n & 7]],
          [/^band_(\d)_sva_dfm_1_1_39_0\[(\d+)\]$/, ([row, n]) => [1, row, n >> 3, n & 7]],
        ],
        total: "5 rows of 32 pixels",
        say: (row, column, panel) => `Row ${row + 1}, column ${column + 1}${panel ? " of the window" : ""}`,
        name: (row, column, panel) => `${panel ? "window " : ""}row ${row + 1}, column ${column + 1}`,
      },
      // The last word goes right to the RAM, and the lowest 64 bits of the row in the source have no registers.
      "incoming-row": { panels: [{ rows: 1, columns: 24, ticks: [1, 8, 16, 24] }], total: "First 24 of 32 pixels (last 8 go straight to RAM)", places: [[/^row_\d+_(\d+)_sva_1\[(\d+)\]$/, ([low, n]) => inLine(low - 64 + n)]], ...inRow },
    },
    output: {
      "output-buffer": {
        across: 31,
        panels: [{ rows: 8, columns: 30, title: "buffer", ticks: [1, 10, 20, 30] }, { rows: 8, columns: 1, title: "port" }],
        one: (word) => (word === 0
          ? {
              panels: [{ rows: 1, columns: 8, title: "word 1" }, { rows: 1, columns: 8, title: "port" }],
              total: "8 pixels, and a copy at the port",
              place: (panel, _row, column) => `${panel} ${column} ${word}`,
            }
          : {
              panels: [{ rows: 1, columns: 8 }],
              total: "8 pixels",
              place: (_panel, _row, column) => `0 ${column} ${word}`,
            }),
        places: [[/^outbuf_1_(?:\d+_)?(\d+)_sva(_1)?(?:\[(\d+)\])?$/, ([low, copy, n]) => [low < 64 && !copy ? 1 : 0, ((low + n) >> 3) & 7, (low + n) >> 6, (low + n) & 7]]],
        total: "30 words of 8 pixels",
        say: (row, column, panel) => `Pixel ${row + 1} of ${panel ? "the word at the port" : `word ${column + 1}`}`,
        name: (row, _, panel) => `pixel ${row + 1}${panel ? " at the port" : ""}`,
      },
      "next-word": { panels: [{ rows: 1, columns: 7 }], total: "First 7 of 8 pixels (last goes straight to finished word)", places: [[/^ow_(?:\d+_)?(\d+)_sva(?:\[(\d+)\])?$/, ([low, n]) => inLine(low - 8 + n)]], ...nth },
      // Pairs of names have the lower seven bits and the upper bit, from the last pixel to the first.
      "finished-word": {
        panels: [{ rows: 1, columns: 8 }],
        places: [[/^while_while_and_(\d+)_itm_1(?:\[(\d+)\])?$/, ([name, n]) => (name === 1 ? null : [0, 0, (17 - name) >> 1, name % 2 ? n : 7])]],
        total: "8 pixels",
        ...nth,
      },
    },
    control: {
      "pipeline-tags": {
        panels: [{ rows: 4, columns: 14, labels: ["valid", "column", "past bottom", "past right"], headers: Array.from({ length: 14 }, (_, i) => String(i + 1)) }],
        total: "14 pipeline stages",
        places: Object.values(HLS.tags).flatMap((names, row) => Object.entries(names).map(([name, stage]) => (
          [new RegExp(`^${name}(?:\\[(\\d)\\])?$`), ([bit]) => [0, row, stage - 1, bit]]))),
        say: (row, column) => `${["Valid", "Column", "Past the bottom edge", "Past the right edge"][row]}, in stage ${column + 1}`,
        name: (row, column) => `${["valid", "column", "past bottom", "past right"][row]}, stage ${column + 1}`,
      },
    },
    kernels: {
      "stored-kernels": {
        across: 18,
        panels: Array.from({ length: 8 }, (_, i) => ({ rows: 4, columns: 4, title: `kernel ${i + 1}`, isPlain: true })),
        one: (kernel) => ({
          panels: [{ rows: 4, columns: 4 }],
          total: "4 rows of 4 values",
          place: (_, row, column) => `${kernel} ${row} ${column}`,
        }),
        places: [[/^kw_(\d+)_sva_dfm_3\[(\d+)\]$/, ([word, n]) => [word >> 1, (word % 2) * 2 + (n >> 5), (n >> 3) & 3, n & 7]]],
        total: "8 kernels, with 4 rows of 4 values",
        say: (row, column, panel) => `Row ${row + 1}, column ${column + 1} of kernel ${panel + 1}`,
        name: (row, column) => `row ${row + 1}, column ${column + 1}`,
      },
      "current-kernel": { panels: [{ rows: 4, columns: 4 }], total: "4 rows of 4 values", places: [[/slc_kk_\d+_(\d+)_itm_1\[(\d+)\]$/, ([low, n]) => [0, (low + n) >> 5, ((low + n) >> 3) & 3, (low + n) & 7]]], ...inRows },
    },
  },
};

// What one square is
const ABOUT = { kernels: "One signed 8-bit value of a kernel.", "image rows": "One 8-bit pixel of the image.", output: "One 8-bit pixel of the output.", control: "This tag moves to the next stage with its result." };
for (const parts of Object.values(GRIDS)) for (const [part, blocks] of Object.entries(parts)) {
  for (const grid of Object.values(blocks)) {
    grid.about = ABOUT[part];
  }
}

export const gridOf = ({ version, part, block }) => GRIDS[version]?.[part]?.[block];

// [panel, row, column, bit] of a register, or null if it isn't part of a value
export function placeIn({ places }, name) {
  for (const [pattern, place] of places) {
    const found = name.match(pattern);
    if (found) return place(found.slice(1).map((n) => (n === undefined ? 0 : n.startsWith("_") ? 1 : Number(n))));
  }
  return null;
}
