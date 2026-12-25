// Reads a layout in the background, since that would stop the page for a while. loadChip() starts one of
// these for each layout, and does the same work itself if it gets null or an error.
import { unpack } from "./cnn-gates.js";
import { pack } from "./cnn-gates-gl.js";

self.onmessage = async ({ data: { file, kinds, viaKinds } }) => {
  try {
    const chip = await unpack(file, kinds);
    const { wirePlace, ...packed } = pack({ ...chip, kinds }, viaKinds);
    // Hand over the arrays instead of copying them.
    const arrays = [chip, chip.wire, chip.via, chip.cellPins, packed].flatMap(Object.values).filter(ArrayBuffer.isView);
    self.postMessage({ ...chip, packed }, arrays.map((array) => array.buffer));
  } catch (error) {
    console.error(error);
    self.postMessage(null); // errors in async functions don't get to the page
  }
};
