// What the sidebar of the layouts says about each part

export const CHIPS = {
  rtl: "The SystemVerilog version. Eight convolvers finish two pixels of the output at a time.",
  hls: "The SystemC version. Four convolvers finish one pixel of the output at a time.",
};

export const PARTS = {
  convolvers: {
    RTL: "Eight convolvers with four 8×8-bit multipliers each. About a third of their area is registers.",
    HLS: "Four convolvers with sixteen multiplications each. Splitting each one in half takes 128 smaller 8×4-bit multipliers in total. About a third of their area is registers.",
  },
  "image rows": {
    RTL: "Three sets of registers for each of the five rows, and the logic that moves pixels between them, DRAM, SRAM, and the convolvers. Each pass over the image covers five rows, and the next one starts two rows lower.",
    HLS: "The registers that collect each row for the image RAM and read it back, and the band of shift registers that the convolvers read from.",
  },
  output: {
    RTL: "A circular buffer of 16 pixels, which go to DRAM eight at a time.",
    HLS: "Clamps the averages, packs them into words, and holds all of the results from one kernel, so that the DMA controller can write them while the convolvers work on the next kernel.",
  },
  kernels: {
    RTL: "Two copies of the kernel, and the row of it that the convolvers are using.",
    HLS: "All eight kernels, and the one that the convolvers are using.",
  },
  control: {
    RTL: "Most of the blocks have their own state machine and counters.",
    HLS: "One state machine and its counters decide what to load and when. The pipeline tags control the convolvers and pooling, since they move along with each result.",
  },
  "ReLU and pool": {
    RTL: "A leaky ReLU for each convolver, and the two pooling units.",
    HLS: "The leaky ReLUs, and the adders that average their results.",
  },
  "image RAM": {
    HLS: "Holds the whole image, with a row in each of its 32 words of 256 bits. The library has no memories, so this is an empty block of about the right size.",
  },
  clock: {
    RTL: "The buffers that send the clock and reset to every register.",
    HLS: "The buffers that send the clock and reset to every register.",
  },
};

const KERNEL = "These registers hold the row of the kernel that the convolvers are using. The source has a copy in "
  + "each convolver, but synthesis merged them since they are always the same.";

export const CORNERS = ["upper left", "upper right", "lower left", "lower right"];
export const SHARED_LOGIC = "Gates that several of these blocks share, or that don't belong to one of them.";
// The same for the blocks where most of it does one thing
export const LEFT_OVER = {
  "rtl load-buffer": "The byte that just came from DRAM, and the logic that chooses between that and the SRAM for each pixel.",
  "rtl convolver-inputs": "Most of these choose rows of the working buffer. The convolvers share them, since their windows overlap.",
  "hls band": "Multiplexers that either shift a row or load a new one, and the buffers that control them.",
  "hls incoming-row": "Buffers between the registers and the image RAM.",
};
const eight = [0, 1, 2, 3, 4, 5, 6, 7];

// What is in each part, by the blocks in extract_layout.py and in the order that they are listed:
// [name, description]. The ones that are only what is left over are gray.
export const BLOCKS = {
  rtl: {
    convolvers: {
      ...Object.fromEntries(eight.map((i) => [`convolver-${i}`, [`convolver ${i + 1}`, `Computes the ${CORNERS[i % 4]} of the four results that a pooling unit averages. `
        + `Convolvers ${i < 4 ? "1 to 4" : "5 to 8"} share a pooling unit.`]])),
      shared: ["shared logic", SHARED_LOGIC, "gray"],
    },
    "image rows": {
      "load-buffer": ["load buffer", "Collects eight columns of five rows from DRAM and SRAM."],
      "waiting-buffer": ["waiting buffer", "Holds the next columns until the working buffer has room for them, and moves them there four at a time."],
      "working-buffer": ["working buffer", "Holds the columns that the convolvers are using, and shifts by four each time they finish."],
      "convolver-inputs": ["convolver inputs", "The pixels that go to each of the eight convolvers this cycle, which are one row of each 4×4 window. A convolver gets zeros instead if its window would go past the right or bottom edge of the image."],
      sram: ["SRAM interface", "Reads the three rows that the last pass saved, and saves three for the next pass. Each word of the SRAM has one column of those rows."],
      shared: ["shared logic", SHARED_LOGIC, "gray"],
    },
    output: {
      "pixel-buffer": ["pixel buffer", "A circular buffer of 16 pixels from the pooling units."],
      snapshot: ["snapshot", "A copy of the eight pixels that are being written, so that the buffer can keep filling."],
    },
    kernels: {
      kernel: ["kernel", "All 16 values of the kernel, from DRAM."],
      "kernel-copy": ["kernel copy", "The kernel again, one cycle later. The source has a copy in each convolver, but synthesis merged them since they are always the same."],
      "kernel-row": ["kernel row", KERNEL],
    },
    control: {
      "row-control": ["image row control", "The state machine and counters that load and shift the rows. The convolvers wait until the next columns have loaded, since their windows reach into them."],
      "dram-reader": ["DRAM reader", "The state machine and addresses that read the kernel and image, and the byte that came from DRAM. Each command reads eight bytes, so the reader gets eight columns of one row before it moves to the next."],
      "dram-writer": ["DRAM writer", "The state machine, addresses, and the byte that is going to DRAM."],
      "convolver-control": ["convolver control", "Each convolver counts the four rows. Only convolvers 4 and 8 signal when the results are ready, since the four for each pooling unit finish together."],
      "output-pins": ["output pins", "The inverters that drive most of the output pins of the chip. Flip-flops drive the rest directly."],
      shared: ["shared logic", SHARED_LOGIC, "gray"],
    },
    "ReLU and pool": {
      relus: ["leaky ReLUs", "One for each convolver. They divide negative totals by four and round them toward zero."],
      "pool-1": ["pooling unit 1", "Averages the results of convolvers 1 to 4."],
      "pool-2": ["pooling unit 2", "Averages the results of convolvers 5 to 8, which are two columns to the right of the others. Its last result in each row is past the edge of the image, so the DRAM writer replaces it with a 0."],
      shared: ["shared logic", SHARED_LOGIC, "gray"],
    },
  },
  hls: {
    convolvers: {
      ...Object.fromEntries(CORNERS.map((corner, i) => [`convolver-${i}`, [`convolver ${i + 1}`, `Computes the ${corner} of the four results that are averaged for each output pixel.`]])),
      shared: ["shared logic", "Mostly buffers that carry the pixels and kernel values to the multipliers.", "gray"],
    },
    "image rows": {
      "row-reg-1": ["first row register", "The row that came out of the image RAM."],
      "row-reg-2": ["second row register", "The same row a cycle later, which keeps the clock period short."],
      band: ["band", "Five rows of the image. They shift by two pixels for each result, so the window for the convolvers always comes from the same end."],
      "incoming-row": ["incoming row", "Collects four words from the DMA controller into one row for the image RAM. The last word doesn't need registers, since it goes to the RAM with the other three as it arrives."],
      shared: ["shared logic", "Mostly buffers after the first row register, since both the second one and the band read from it.", "gray"],
    },
    output: {
      "output-buffer": ["output buffer", "A shift register of 30 words, which is all of the results from one kernel. It moves the words toward the port, so the port doesn't need a large multiplexer to choose one."],
      "next-word": ["next word", "Collects the results of a row into words of eight for the buffer. Each row only has 15, so a zero fills the second word."],
      "finished-word": ["finished word", "The next word once its last result arrives, on its way to the buffer."],
      clipping: ["clamping", "Clamps each average to the range of −128 to 127, and adds 128 so that the pixel is never negative."],
    },
    kernels: {
      "stored-kernels": ["stored kernels", "All eight kernels, with 16 values each."],
      "current-kernel": ["current kernel", "The kernel that the convolvers are using, split into the halves of each value. Choosing it from the eight kernels has its own cycle, so that it doesn't add to the delay of the multipliers. The multipliers read a copy of it from a cycle later, which is in some of the registers of the product adders."],
    },
    control: {
      states: ["states", "Each state has its own flip-flop except for st_fl, which is when all of the others are off. Three more flip-flops hold whether the results of the last kernel are waiting for the next image, and whether there are any more images."],
      counters: ["counters", "Count words, rows, and steps. Most have a flip-flop for whether they are at their last value, which keeps the logic for the next state short."],
      "pipeline-tags": ["pipeline tags", "Registers that move through the pipeline with each result, and hold its column and whether it is valid or past the edge of the image. The column decides when a word of the output is full."],
      "ports-and-ram": ["ports and RAM", "The handshakes with the CPU and DMA controller, and the logic that decides when to read and write the image RAM and band. The ports never block, so the pipeline keeps moving while one of them waits."],
      "output-pins": ["output pins", "The inverters that drive the outputs of the accelerator."],
      shared: ["shared logic", SHARED_LOGIC, "gray"],
    },
    "ReLU and pool": {
      relus: ["leaky ReLUs", "One for each convolver. They divide negative results by four and round them toward zero."],
      average: ["average", "Adds the four results with carry-save adders, and divides the sum by four, rounding toward zero."],
      shared: ["shared logic", SHARED_LOGIC, "gray"],
    },
  },
};

const sum = (n, count) => [count > 1 ? `sums of ${n}` : `sum of ${n}`, count > 1 ? `${count} adders, and the pipeline registers that hold their results.` : `Adds the two sums of ${n / 2}, and holds the result of the convolution in registers.`, "sum", `Adds two ${n > 2 ? `sums of ${n / 2}` : "products"}, and holds the result in registers.`];

// What is in each convolver, and the units that some of the other blocks have:
// [name, description (or one for each version), name of one if there are several, description of that]
export const STAGES = {
  pixels: ["pixel registers", "Two sets of registers for each pixel. The second set is the pipeline stage before the multipliers.", "pixel", "Two sets of registers for one pixel. The second set is the pipeline stage before the multiplier."],
  multiplier: ["multipliers", {
    rtl: "Each multiplies a signed 8-bit pixel by a signed 8-bit kernel value. The source only has a × here, so synthesis chose all of these gates.",
    hls: "Each multiplies a signed 8-bit pixel by the upper and lower halves of a kernel value separately, and holds both results in pipeline registers.",
  }, "multiplier", {
    rtl: "Multiplies a signed 8-bit pixel by a signed 8-bit kernel value. The source only has a × here, so synthesis chose all of these gates.",
    hls: "Multiplies a signed 8-bit pixel by the upper and lower halves of a kernel value separately, and holds both results in pipeline registers.",
  }],
  product: ["product registers", "The pipeline stage after the multipliers, which keeps the multipliers and the adder in separate clock cycles.", "product", "Holds the 16-bit product of a pixel and a kernel value for the adder."],
  adder: ["adder", "Adds the four products both with and without the total. The first row of the kernel starts a new total, so only one of the sums is used each time."],
  total: ["total", "Holds the 20-bit sum of the rows so far."],
  relu: ["leaky ReLU", "Divides negative totals by four and rounds them toward zero."],
  result: ["result", "Holds the 20-bit result for the pooling unit."],
  control: ["control", "Counts the four rows. Only convolvers 4 and 8 signal when the results are ready, since the four for each pooling unit finish together."],
  combine: ["product adders", "Each multiplier has two halves, for the upper and lower four bits of the kernel value. These add the halves together, and the next adders use the products in the same cycle. The registers only hold products while the pipeline first fills, so some of them hold a copy of the kernel for the multipliers instead.", "product adder", "Adds the two halves of a multiplier together. The next adder uses the product in the same cycle, so the registers only hold it while the pipeline first fills. In some of these adders, four of them hold a copy of part of the kernel for the multipliers instead."],
  sum2: sum(2, 8),
  sum4: sum(4, 4),
  sum8: sum(8, 2),
  sum16: sum(16, 1),
  convolver: ["convolvers", "", "convolver", "Counts the four rows. Only convolvers 4 and 8 signal when the results are ready, since the four for each pooling unit finish together."],
  row: ["rows", "", "row", {
    "rtl image rows": "The registers for eight pixels of one row, and the logic that chooses what goes into them.",
    "hls image rows": "The registers for all 32 pixels of one row, and the logic that shifts them.",
    "rtl kernels": "The registers for the four values in one row of the kernel.",
  }],
  word: ["words", "", "word", "Eight results of 8 bits, which move one word closer to the port when the buffer shifts."],
  kernel: ["kernels", "", "kernel", "The registers for the 16 values of one kernel, and the logic that loads them."],
  pixel: ["pixels", "", "pixel", "The registers for one 8-bit pixel of the output, and the logic that loads them."],
};

export const GATES = {
  register: "registers",
  adder: "full and half adders",
  xor: "XOR and XNOR",
  logic: "other gates",
  buffer: "buffers and inverters",
};

export function gateGroup(kind) {
  if (/^DFF/.test(kind)) return "register";
  if (/^[FH]A_/.test(kind)) return "adder";
  if (/^XN?OR/.test(kind)) return "xor";
  if (/^(CLK)?BUF|^INV/.test(kind)) return "buffer";
  return "logic";
}

const NAMES = {
  DFFR: "flip-flop with reset",
  DFFS: "flip-flop with set",
  DFF: "flip-flop",
  FA: "full adder",
  HA: "half adder",
  BUF: "buffer",
  CLKBUF: "buffer",
  INV: "inverter",
  MUX2: "2-input multiplexer",
};

// Names such as NAND2_X1, where the last number is the drive strength. In AOI and OAI gates, each
// digit is how many inputs one of the first gates has.
export function gateName(kind) {
  const [base] = kind.split("_");
  if (NAMES[base]) return NAMES[base];
  const [, type, inputs] = base.match(/^([A-Z]+)(\d+)$/);
  if (type === "AOI") return `AND-OR-invert gate (${[...inputs].join("-")})`;
  if (type === "OAI") return `OR-AND-invert gate (${[...inputs].join("-")})`;
  return `${inputs}-input ${type} gate`;
}
