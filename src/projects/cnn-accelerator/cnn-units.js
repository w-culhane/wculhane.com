// The smaller things in each block of the layouts: { name, about, find }, by the names of their registers.
// cnn-layout-model.js finds their cells, and cnn-diagrams.js draws some of them.
import { adderUnits, reluUnits } from "./cnn-adders.js";
import { anyOf, bitsOf, HLS, RTL, upTo } from "./cnn-registers.js";

// Some are in one of the copies in a block, which "of" has. With "gates", they also have the gates that
// feed only those registers, and with "only", they don't have the registers.
const pool = (i) => ({
  ...Object.fromEntries([0, 1, 2, 3].map((n) => [`result ${n + 1}`, { find: RTL.pool.result(i, n), about: `The 20-bit result of convolver ${4 * i + n + 1}.` }])),
  add: { name: "add 4 results", isAdder: true, about: "Two rows of full adders turn the four results into two numbers with the same sum, without waiting for carries to go from bit to bit." },
  sum: { name: "carry tree", isAdder: true, about: "Adds the two numbers from the full adders. Synthesis combined the end of this with the division and clamping, so the higher bits don't have their own sums." },
  clamp: { name: "divide and clamp", isAdder: true, isMixed: true, about: "Finishes the sum, divides it by four rounding toward zero, and clamps it to the range of −128 to 127. Synthesis combined these, so most of the gates aren't for only one of them." },
  valid: { find: RTL.pool.valid(i), about: "Delays the valid signal to match the results." },
  pixel: { find: RTL.pool.pixel(i), about: "Holds the 8-bit pixel for the output." },
});
const state = (name) => ({ name: "state", about: "Holds the state, and has the logic for the next one.", find: bitsOf(name), gates: true });

const UNITS = {
  rtl: {
    "image rows": { sram: {
      state: state(RTL.sram.state),
      "write data": { gates: true, find: RTL.sram.writeData, about: "The pixels that go to the SRAM, and the write enable. They go through extra registers on the way to the pins." },
      "read data": { gates: true, find: RTL.sram.readData, about: "The pixels that came from the SRAM, on their way to the load buffer." },
      "address pins": { gates: true, find: RTL.sram.addressPins, about: "The last registers for the addresses before the pins." },
      "read valid": { gates: true, find: RTL.sram.readValid, about: "Follows each read through the pipeline, so that the load buffer takes the pixels when they arrive." },
    } },
    "ReLU and pool": { relus: reluUnits(8), "pool-1": pool(0), "pool-2": pool(1) },
    control: {
      "row-control": {
        state: state(RTL.rowControl.state),
        handshakes: { gates: true, find: RTL.rowControl.handshakes, about: "The start and ready signals of the accelerator and the DRAM reader, and whether a pixel arrived." },
        "buffer full": { gates: true, find: RTL.rowControl.bufferFull, about: "Whether the load buffer just filled, which moves it into the waiting buffer." },
        "convolver signals": { gates: true, find: RTL.rowControl.convolverSignals, about: "Whether the convolver inputs are valid, and which row of the kernel they are for." },
      },
      "dram-reader": { state: state(RTL.dramReader.state), address: { gates: true, find: RTL.dramReader.address, about: "Adds the row and column, and then 0 to 4 more rows as the cycle counter goes through the rows of the pass." },
        command: { gates: true, find: RTL.dramReader.command, about: "Whether to read from DRAM this cycle." },
        handshake: { gates: true, find: RTL.dramReader.handshake, about: "The start signal from the image row control, and whether this is ready for it." },
        "pixel read": { gates: true, find: RTL.dramReader.pixelRead, about: "The byte that came from DRAM, and whether it is a pixel." } },
      "dram-writer": { state: state(RTL.dramWriter.state), command: { gates: true, find: RTL.dramWriter.command, about: "Whether to write to DRAM this cycle." },
        "end of row": { gates: true, find: RTL.dramWriter.endOfRow, about: "Marks the end of a row, where the second pixel of the pair is a 0." },
        "pixel sent": { gates: true, find: RTL.dramWriter.pixelSent, about: "The byte that is going to DRAM." } },
      "convolver-control": {
        ...Object.fromEntries([0, 1, 2, 3, 4, 5, 6, 7].map((i) => [`state ${i}`, { name: "state", of: { stage: "convolver", lane: i }, ...state(RTL.convolver.state(i)) }])),
        "delay 0": { name: "valid and row", of: { stage: "convolver", lane: 0 }, find: RTL.convolver.delays, about: "Delays the valid signal and the row to match the pixels. Synthesis merged these for all eight convolvers." },
        ...Object.fromEntries([3, 7].map((i) => [`done ${i}`, { name: "result ready", of: { stage: "convolver", lane: i }, gates: true, find: RTL.convolver.done(i), about: "Tells the pooling unit that the results are ready." }])),
      },
    },
  },
  hls: {
    convolvers: Object.fromEntries([0, 1, 2, 3].map((i) => [`convolver-${i}`, Object.fromEntries(Array.from({ length: 16 }, (_, lane) => {
      return ["upper", "lower"].map((half) => [`${half} ${lane}`, {
        name: `${half} 4 bits`,
        of: { stage: "multiplier", lane },
        isAdder: true,
        about: half === "upper"
          ? "Multiplies the pixel by the upper four bits of the kernel value, which have its sign. Each two of those bits pick 0, 1, or 2 times the pixel, or the negative of that, so there are only two numbers to add. This is Booth encoding."
          : "Multiplies the pixel by the lower four bits of the kernel value, which are never negative. There is a row of ANDs for each of them.",
      }]);
    }).flat())])),
    output: {
      clipping: {
        clip: { name: "clamp to 8 bits", gates: true, only: true, find: HLS.clipping.pixel, about: "Clamps the average to the range of −128 to 127, and adds 128 so that the pixel is never negative." },
        pixel: { find: HLS.clipping.pixel, about: "Holds the pixel until it goes into a word." },
      },
    },
    control: {
      "ports-and-ram": {
        handshakes: { gates: true, find: HLS.ports.all, about: "One flip-flop for each port, for when it is ready or valid." },
        "RAM access": { gates: true, find: HLS.ports.ramAccess, about: "Controls the image RAM, such as when to write a row to it." },
        "band loads": { gates: true, find: HLS.ports.bandLoads, about: "Decides when the row registers load, when rows go into the band, and when the band shifts." },
      },
    },
    "ReLU and pool": {
      relus: Object.fromEntries(HLS.relu.results.flatMap((find, i) => [
        [`choose ${i}`, { name: "÷ 4 if negative", of: { stage: "relu", lane: i }, isAdder: true, about: "Divides negative results by four by moving each bit down two places. This rounds down, so it adds 1 if either of the two bits that this drops is 1." }],
        [`result ${i}`, { name: "result", of: { stage: "relu", lane: i }, find, about: "Holds the 20-bit result for the average." }],
        ...(i === 1 || i === 2 ? [[`edge ${i}`, { name: "edge", of: { stage: "relu", lane: i }, find: anyOf([HLS.relu.edges[i]]), about: `Sets results past the ${i === 1 ? "right" : "bottom"} edge of the image to 0, since the kernel would reach outside of the image there.` }]] : []),
      ])),
      average: {
        csa: { name: "carry-save adders", isAdder: true, about: "Two rows of full adders reduce the four results to two numbers with the same sum, without carrying between bits." },
        low: { name: "add lower half", isAdder: true, about: "Adds the lower halves of the two numbers. The next stage adds the carry from this to the upper half, so that it doesn't have to go through all of the bits in one cycle." },
        high: { name: "add upper half", isAdder: true, about: "Adds the upper halves at the same time, without waiting for the carry from the lower half." },
        carry: { name: "add the carry", isAdder: true, about: "Adds the carry to the upper half a cycle later, which keeps the clock period short." },
        held: { name: "hold low bits", isAdder: true, about: "Holds the lower bits of the sum for a cycle while the upper half gets its carry. The lowest two only matter for rounding, so they only load if the sum is negative." },
        divide: { name: "divide by 4", isAdder: true, about: "Drops the two lowest bits of the sum to divide it by four. This rounds down, so negative sums need to have 1 added if either of those bits is 1." },
      },
    },
  },
};

// The counters: [name, the registers of its bits, register for whether it is at its last value, state, register of that]
export const COUNTERS = {
  rtl: {
    "image rows": {
      sram: [["read address", RTL.sram.readAddress], ["write address", RTL.sram.writeAddress]],
    },
    control: {
      "row-control": [
        ["column to load", RTL.rowControl.loadColumn],
        ["row to load", RTL.rowControl.loadRow],
        ["loads in row", RTL.rowControl.loadCount],
        ["passes loaded", RTL.rowControl.loadPass],
        ["kernel row number", RTL.rowControl.kernelRow],
        ["steps in row", RTL.rowControl.stepCount],
        ["passes done", RTL.rowControl.pass],
        ["wait timer", RTL.rowControl.waitTimer],
      ],
      "dram-reader": [["cycle", RTL.dramReader.cycle], ["column address", RTL.dramReader.column], ["row address", RTL.dramReader.row]],
      "dram-writer": [
        ["cycle", RTL.dramWriter.cycle],
        ["address", RTL.dramWriter.address],
        ["pixel to send", RTL.dramWriter.pixel],
        ["write position", RTL.dramWriter.writePosition],
        ["read position", RTL.dramWriter.readPosition],
        ["pairs in row", RTL.dramWriter.pairs],
      ],
      "convolver-control": upTo(8).map((i) => ["rows added", RTL.convolver.rowsAdded(i)]),
    },
  },
  hls: {
    control: {
      counters: [
        ["image word", ...HLS.counters.imageWord, "st_img", HLS.states.st_img],
        ["kernel word", ...HLS.counters.kernelWord, "st_ker", HLS.states.st_ker],
        ["band step", ...HLS.counters.bandStep, "st_band", HLS.states.st_band],
        ["output column", ...HLS.counters.column, "st_comp", HLS.states.st_comp],
        ["cycle", ...HLS.counters.cycle, "st_fl"],
        ["result word", ...HLS.counters.resultWord, "st_drain", HLS.states.st_drain],
        ["output row", ...HLS.counters.row],
        ["kernel number", ...HLS.counters.kernel],
        ["images left", ...HLS.counters.imagesLeft],
        ["row to read", ...HLS.counters.readRow],
        ["next band", ...HLS.counters.nextBand],
      ],
    },
  },
};
// What they are for, by the names above
const ABOUT = {
  "rtl image rows sram": { "read address": "Where the next columns come from in the SRAM.", "write address": "Where the next columns go in the SRAM." },
  "rtl control row-control": {
    "column to load": "The column of the load buffer that the next pixel goes to. It counts down from 7, since DRAM sends the last byte of each eight first.",
    "row to load": "The row of the load buffer that the next pixel goes to. After the first pass, only two rows come from DRAM, so it counts between those.",
    "loads in row": "How many times the load buffer has filled in this pass. Each is eight columns.",
    "passes loaded": "How many passes over the image have been loaded.",
    "kernel row number": "The row of the kernel that the convolvers are using, which also selects their rows of the working buffer.",
    "steps in row": "How many times the working buffer has shifted in this pass. Each is four columns.",
    "passes done": "How many passes over the image the convolvers have finished.",
    "wait timer": "Counts to 40 at the end, while the last results finish.",
  },
  "rtl control dram-reader": {
    cycle: "The cycle within this step of the reads, which decides when to send commands and which row to read.",
    "column address": "The column of the next pixels to read. DRAM sends eight at a time, so the lower three bits are always 0.",
    "row address": "The start of the top row of this pass, which is added to the column. The other rows are each 1,024 bytes after the last.",
  },
  "rtl control dram-writer": {
    cycle: "The cycle within each write, which takes 14.",
    address: "Where the next eight pixels go in DRAM.",
    "pixel to send": "Which of the eight pixels in the snapshot goes to DRAM next. It counts down from 7, since DRAM takes the last byte of each eight first.",
    "write position": "Where the next two pixels go in the buffer.",
    "read position": "Which half of the buffer goes to DRAM next.",
    "pairs in row": "How many pairs of pixels are done in this row, so that the last one of the row can be a 0.",
  },
  "rtl control convolver-control": { "rows added": "How many of the four rows of the kernel are in the total." },
  "hls control counters": {
    "image word": "The word of the image that is coming in, out of 128.",
    "kernel word": "The word of the kernels that is coming in, out of 16.",
    "band step": "The step of filling the band with rows from the image RAM, out of 7. After the first band it starts at the third step, since the first two rows of the next band are read early.",
    "output column": "The column of the output that the convolvers are starting, out of 15.",
    cycle: "Counts the 13 cycles that the last results of a kernel take to go through the pipeline.",
    "result word": "The word of the results that is going out, out of 30.",
    "output row": "The row of the output that the convolvers are on, out of 15.",
    "kernel number": "Which of the eight kernels the convolvers are using.",
    "images left": "How many images still need their kernels.",
    "row to read": "The next row to read from the image RAM.",
    "next band": "The first of the two rows to read early for the next band. It moves by two, so it doesn't need the lowest bit.",
  },
};
export const isPerLane = (version, part, block) => version === "rtl" && part === "control" && block === "convolver-control";

// The counters are also units, with the gates that feed only them.
for (const [version, parts] of Object.entries(COUNTERS)) {
  for (const [part, blocks] of Object.entries(parts)) {
    for (const [block, counters] of Object.entries(blocks)) {
      UNITS[version][part] ??= {};
      UNITS[version][part][block] ??= {};
      counters.forEach(([name, signals, last], i) => {
        const key = isPerLane(version, part, block) ? `${name} ${i}` : name;
        UNITS[version][part][block][key] = { name, about: ABOUT[`${version} ${part} ${block}`][name], signals, last, ...(key !== name && { of: { stage: "convolver", lane: i } }), gates: true, find: anyOf([...signals, ...(last ? [last] : [])]) };
      });
    }
  }
}

// Whatever is left over in each block or copy
for (const blocks of Object.values(UNITS).flatMap((parts) => Object.values(parts))) {
  for (const units of Object.values(blocks)) {
    for (const { of } of Object.values(units)) {
      units[of ? `other ${of.lane}` : "other"] ??= { name: "shared logic", of, isRest: true, about: "Gates that several of these share, or that don't belong to one of them." };
    }
  }
}

// The adders have more, which don't go by the names of registers.
for (const [version, count] of [["rtl", 8], ["hls", 4]]) {
  UNITS[version].convolvers ??= {};
  for (const block of upTo(count).map((i) => `convolver-${i}`)) UNITS[version].convolvers[block] = { ...UNITS[version].convolvers[block], ...adderUnits(version) };
}

export const unitsOf = ({ version, part, block }) => UNITS[version]?.[part]?.[block];
