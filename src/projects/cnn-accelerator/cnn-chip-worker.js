// Turns a layout into what the 3D viewer draws in the background, since that would stop the page for a while.
// cnn-chip-3d.js does the same work itself if it gets null or an error.
import { packScene } from "./cnn-chip-scene.js";

self.onmessage = ({ data: { chip, library } }) => {
  try {
    const scene = packScene(chip, library);
    const arrays = [...scene.layers, scene.places].flatMap(Object.values).filter(ArrayBuffer.isView);
    self.postMessage(scene, arrays.map((array) => array.buffer));
  } catch (error) {
    console.error(error);
    self.postMessage(null);
  }
};
