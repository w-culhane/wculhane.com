const all = (root, query) => [...root.querySelectorAll(query)];

  // Buttons and a slider that step through the cycles of a figure.
  function player(host, delay, draw, noteAt) {
    const [back, play, next] = ["back", "play", "next"].map((name) => host.querySelector(`[data-do="${name}"]`));
    const slider = host.querySelector("input");
    const readout = host.querySelector("output");
    const notes = all(host, ".notes p");
    const last = Number(slider.max) - 1;
    const delayAt = typeof delay === "function" ? delay : () => delay;
    let at = 0;
    let timer = 0;
    // The figure starts partway through, so the first play goes back to the beginning unless
    // the reader has already moved it. Some browsers also restore the slider after a reload.
    let fresh = slider.value === slider.defaultValue;

    function go(to) {
      at = Math.max(0, Math.min(last, to));
      slider.value = at + 1;
      readout.textContent = `${at + 1} / ${last + 1}`;
      back.disabled = at === 0;
      next.disabled = at === last;
      const note = noteAt(at);
      notes.forEach((p, i) => p.classList.toggle("on", i === note));
      draw(at);
    }

    function stop() {
      clearTimeout(timer);
      timer = 0;
      fresh = false;
      play.setAttribute("aria-label", "Play");
    }

    back.addEventListener("click", () => { stop(); go(at - 1); });
    next.addEventListener("click", () => { stop(); go(at + 1); });
    slider.addEventListener("input", () => { stop(); go(slider.value - 1); });
    play.addEventListener("click", () => {
      if (timer) {
        stop();
        return;
      }
      if (fresh || at === last) go(0);
      fresh = false;
      play.setAttribute("aria-label", "Pause");
      const advance = () => {
        go(at + 1);
        if (at === last) stop();
        else timer = setTimeout(advance, delayAt(at));
      };
      timer = setTimeout(advance, delayAt(at));
    });
    play.disabled = false;
    slider.disabled = false;
    go(slider.value - 1);
  }

  const latest = (starts) => (at) => starts.findLastIndex((start) => start <= at);

  function buffers(host, { cells, rows, notes }) {
    const squares = all(host, ".bc").slice(0, 120);
    const reading = host.querySelector(".reading");
    const block = host.querySelector(".five");
    // The cycles of each repetition in which pixels move along each arrow
    const moves = all(host, "[data-move]").map((arrow) => [arrow, arrow.dataset.move.split(" ").map(Number)]);
    const top = 29;
    player(host, 500, (at) => {
      // The pattern repeats every 48 cycles, so that is what came before the first one.
      const before = cells[at > 0 ? at - 1 : 47];
      squares.forEach((square, i) => {
        // Pixels that just arrived in the loading buffer have the color of where they came from.
        const arrived = i < 40 && cells[at][i] !== before[i];
        square.setAttribute("class", `bc b${cells[at][i]}${arrived ? (i < 24 ? " from-sram" : " from-dram") : ""}`);
      });
      moves.forEach(([arrow, cycles]) => arrow.classList.toggle("on", cycles.includes(at % 16)));
      [reading, block].forEach((box) => box.setAttribute("visibility", rows[at] < 0 ? "hidden" : "visible"));
      if (rows[at] >= 0) reading.setAttribute("y", top + 13 * rows[at]);
    }, latest(notes));
  }

  function convolver(host, steps, notes) {
    const names = ["reg", "mp", "mk", "pr"].flatMap((name) => [0, 1, 2, 3].map((i) => name + i)).concat("acc0", "res0");
    // The input registers are left out of the figure.
    const values = names.map((name) => host.querySelector(`[data-v="${name}"] text`));
    const groups = all(host, "[data-g]");
    const labels = all(host, "[data-row]");
    player(host, 1200, (at) => {
      const { v, r } = steps[at];
      values.forEach((text, i) => { if (text) text.textContent = v[i]; });
      groups.forEach((g) => {
        const row = r[g.dataset.g];
        g.classList.toggle("on", row >= 0);
        // The later registers hold results from all of the rows.
        for (let i = 0; i < 4; i++) g.classList.toggle(`row${i}`, g.dataset.g < 4 && row === i);
      });
      labels.forEach((label) => {
        const row = r[label.dataset.row];
        const range = label.dataset.row === "3" && row > 0 ? "rows 1\u2013" : "row ";
        label.textContent = row < 0 ? "" : range + (row + 1);
      });
    }, latest(notes));
  }

  // Only has the cycles in which something changes, since most of them are spent waiting
  function writer(host, { values, steps }) {
    const FIRST = 280; // column of the first value
    const SIZE = 16;
    const [slots, copies, outputs] = [".slot", ".copy", ".out"].map((query) => all(host, query));
    const [count, arrive, pool, copy, send, cycle] = ["count", "arrive", "pool", "copy", "send", "cycle"].map((name) => host.querySelector(`[data-w="${name}"]`));
    // Shows a pixel as a gray square, or an empty one. The contrast is higher than in the
    // output image, since these values are all close to zero.
    const paint = (square, column, name) => {
      const value = column === null ? null : values[column - FIRST];
      const [shape, text] = square.children;
      const gray = 128 + 10 * value;
      if (value === null) shape.removeAttribute("fill");
      else shape.setAttribute("fill", `rgb(${gray},${gray},${gray})`);
      if (text) text.textContent = value ?? "";
      square.setAttribute("class", `px ${name}`);
    };
    player(host, 700, (at) => {
      const [next, read, left, sending, arrived, time] = steps[at];
      cycle.textContent = `cycle ${time}`;
      const base = read - 8; // the eight pixels that were copied last
      slots.forEach((slot, i) => {
        const column = read + ((i - read) % SIZE + SIZE) % SIZE;
        paint(slot, column < next ? column : null, `slot${arrived && column < next && column >= next - 2 ? " now" : ""}`);
      });
      copies.forEach((square, i) => paint(square, i < left ? base + i : null, `copy${sending && i === left - 1 ? " now" : ""}`));
      outputs.forEach((square, i) => {
        const column = FIRST + i;
        paint(square, column < base || (column < read && column >= base + left) ? column : null, "out");
      });
      count.textContent = next - read;
      count.classList.toggle("full", next - read >= 8);
      // The arrow stays on the pair that was just written until the next one arrives.
      const turn = (next % SIZE + SIZE - 1) % SIZE / SIZE * 360;
      arrive.setAttribute("transform", `rotate(${turn} 112 106)`);
      const angle = turn * Math.PI / 180;
      pool.setAttribute("x", (112 + 104 * Math.sin(angle)).toFixed(1));
      pool.setAttribute("y", (110 - 94 * Math.cos(angle)).toFixed(1));
      arrive.classList.toggle("on", arrived === 1);
      copy.classList.toggle("on", at > 0 && read !== steps[at - 1][1]);
      send.classList.toggle("on", sending === 1);
    }, latest([0, 2, 3, 4, 8]));
  }

  function band(host) {
    const svg = host.querySelector("svg");
    const image = [...svg.dataset.image].map(Number);
    const cells = all(host, "rect.pl");
    const [rows, read, view, end] = ["rows", "read", "window", "end"].map((name) => host.querySelector(`[data-k="${name}"]`));
    const loads = all(host, ".load");
    const shifts = all(host, ".shift");
    const SIZE = Number(svg.dataset.size);
    const RAM_X = Number(svg.dataset.ramX);
    const TOP = Number(svg.dataset.ramY);
    const PIXEL = Number(svg.dataset.pixel);
    const WINDOW = Number(svg.dataset.window);
    const STRIDE = Number(svg.dataset.stride);
    const STEPS = (SIZE - STRIDE) / STRIDE;
    const BAND_ROWS = Array.from({ length: WINDOW }, (_, n) => n);
    // Each step has the note to show, the first row of the band, the row that the RAM reads,
    // the row in each of the seven registers, and how far the band has shifted.
    const steps = [];
    // The last band has one row that is past the bottom of the image.
    const inside = (row) => (row < SIZE ? row : null);
    const bandLoads = (first, from, note) => {
      for (let i = from; i < WINDOW + 2; i += 1) {
        const at = (n) => (n >= 0 && n < WINDOW ? inside(first + n) : null);
        steps.push([note, first, at(i), [at(i - 1), at(i - 2), ...BAND_ROWS.map((n) => (n < i - 2 ? inside(first + n) : null))], 0, false]);
      }
    };
    for (let first = 0; first < SIZE - STRIDE; first += STRIDE) {
      // The explanations are for the first band and the start of the second.
      const explain = first === 0;
      if (explain) bandLoads(0, 0, 0);
      else bandLoads(first, 2, first === STRIDE ? 3 : 4);
      for (let i = 0; i < STEPS; i += 1) {
        // The first two rows of the next band are read during the last two windows.
        const early = i >= STEPS - 2 && first < SIZE - 2 * STRIDE;
        const note = explain ? (early ? 2 : 1) : (first === STRIDE && i === 0 ? 3 : 4);
        const inBand = BAND_ROWS.map((n) => inside(first + n));
        steps.push([note, first, early ? inside(first + STRIDE + (i - (STEPS - 2))) : null, [early && i === STEPS - 1 ? first + STRIDE : null, null, ...inBand], STRIDE * i, true]);
      }
    }
    // The rest of the image goes by faster, since it only repeats.
    player(host, (at) => (at < 27 ? 600 : 60), (at) => {
      const [, first, reading, held, shift, computing] = steps[at];
      cells.forEach((cell, i) => {
        const line = Math.floor(i / SIZE);
        const column = (i % SIZE) + (line > 1 ? shift : 0);
        const level = held[line] === null || column >= SIZE ? 0 : image[SIZE * held[line] + column];
        cell.setAttribute("class", level ? `pl p${level}` : "pl");
      });
      rows.setAttribute("y", TOP + PIXEL * first);
      rows.setAttribute("height", PIXEL * Math.min(WINDOW, SIZE - first));
      read.setAttribute("visibility", reading === null ? "hidden" : "visible");
      if (reading !== null) read.setAttribute("y", TOP + PIXEL * reading);
      [view, end].forEach((box) => box.setAttribute("visibility", computing ? "visible" : "hidden"));
      [reading, held[0], held[1]].forEach((row, i) => loads[i].classList.toggle("on", row !== null));
      shifts.forEach((arrow) => arrow.classList.toggle("on", computing));
      view.setAttribute("x", RAM_X + PIXEL * shift);
      view.setAttribute("y", TOP + PIXEL * first);
      view.setAttribute("width", PIXEL * Math.min(WINDOW, SIZE - shift));
      view.setAttribute("height", PIXEL * Math.min(WINDOW, SIZE - first));
    }, (at) => steps[at][0]);
  }
  const imageBuffer = document.getElementById("cnn-band");
  if (imageBuffer) band(imageBuffer);

  function outputBuffer(host) {
    const svg = host.querySelector("svg");
    const stages = all(host, "[data-p]");
    const bytes = all(host, ".byte");
    const [fill, store, send] = all(host, ".move");
    const ROWS = Number(svg.dataset.rows);
    const COLUMNS = Number(svg.dataset.columns);
    const STAGES = Number(svg.dataset.stages);
    const WORDS = Number(svg.dataset.words);
    const FIRST_BAND = Number(svg.dataset.firstBand);
    const BAND = Number(svg.dataset.band);
    const WORD_BYTES = Number(svg.dataset.wordBytes);
    const DRAIN = STAGES - 1;
    const WORDS_PER_ROW = Math.ceil(COLUMNS / WORD_BYTES);
    const HAS_ZERO_PAD = COLUMNS % WORD_BYTES !== 0;
    const isEndOfWord = (col) => col === COLUMNS - 1 || (col + 1) % WORD_BYTES === 0;
    // The row and column that enter the pipeline in each cycle. Loading a band takes five
    // cycles, or seven for the first one.
    const issued = Array(FIRST_BAND).fill(null);
    for (let row = 0; row < ROWS; row += 1) {
      if (row > 0) issued.push(...Array(BAND).fill(null));
      for (let column = 0; column < COLUMNS; column += 1) issued.push([row, column]);
    }
    const SENDING = issued.length + DRAIN; // cycles to compute a kernel
    player(host, (at) => (at < 50 || at >= SENDING ? 180 : 45), (at) => {
      stages.forEach((stage, i) => {
        const result = issued[at - i];
        stage.setAttribute("class", result ? `stage on r${result[0] % 2}` : "stage");
        stage.querySelector("text").textContent = result ? result[1] : "";
      });
      const last = issued[at - DRAIN];
      const done = issued.slice(0, Math.max(0, at - DRAIN)).filter(Boolean).at(-1);
      const [row, column] = done || [0, -1];
      const words = WORDS_PER_ROW * row + Math.floor((column + 1) / WORD_BYTES) + (column === COLUMNS - 1 && HAS_ZERO_PAD ? 1 : 0);
      const partial = isEndOfWord(column) ? 0 : (column + 1) % WORD_BYTES;
      const sent = Math.max(0, at - SENDING);
      fill.classList.toggle("on", Boolean(last));
      store.classList.toggle("on", Boolean(last) && isEndOfWord(last[1]));
      send.classList.toggle("on", at >= SENDING && sent < WORDS);
      bytes.forEach((byte, i) => {
        const slot = Math.floor(i / WORD_BYTES);
        const idx = i % WORD_BYTES;
        let state = "";
        if (slot < WORDS) {
          const word = slot - WORDS + words + sent;
          if (word >= 0 && word < words) state = word % WORDS_PER_ROW && idx === 0 && HAS_ZERO_PAD ? " zero" : ` r${Math.floor(word / WORDS_PER_ROW) % 2}`;
        } else if (idx < partial) {
          state = ` r${Math.floor(words / WORDS_PER_ROW) % 2}`;
        }
        byte.setAttribute("class", `byte${state}`);
      });
    }, (at) => {
      if (at >= SENDING) return 3;
      if (at >= SENDING - DRAIN) return 2;
      return at < FIRST_BAND ? 0 : 1;
    });
  }
  const output = document.getElementById("cnn-output");
  if (output) outputBuffer(output);

  // Every read is eight bytes, so one step is one read. The middle of each row is skipped.
  function reader(host) {
    const COLUMNS = [0, 8, 1016];
    const reads = [[0, 5], [5, 2], [7, 2]].flatMap(([row, rows]) =>
      COLUMNS.flatMap((column) => Array.from({ length: rows }, (_, i) => ({ row, column, i }))));
    const field = (name) => host.querySelector(`[data-r="${name}"]`);
    const [row, column, cycle, step, address] = ["row", "col", "cyc", "step", "addr"].map(field);
    const [columnTick, rowTick] = ["col", "row"].map((name) => host.querySelector(`[data-tick="${name}"]`));
    const paths = all(host, ".sel[data-row]");
    const blocks = new Map(all(host, ".rd").map((block) => [block.dataset.at, block]));
    const order = reads.map((read) => blocks.get(`${read.row + read.i},${read.column}`));
    player(host, 700, (at) => {
      const read = reads[at];
      const before = reads[at - 1] ?? read;
      row.textContent = read.row;
      column.textContent = read.column;
      cycle.textContent = 8 * read.i;
      // The row first moves past the five rows that were read together.
      step.textContent = read.row > 5 ? "+2" : "+5";
      columnTick.classList.toggle("on", read.column !== before.column);
      rowTick.classList.toggle("on", read.row !== before.row);
      address.textContent = (16 + 1024 * (read.row + read.i) + read.column).toLocaleString("en-US");
      paths.forEach((path, i) => path.classList.toggle("on", i === read.i));
      order.forEach((block, i) => {
        block.classList.toggle("done", i < at);
        block.classList.toggle("now", i === at);
      });
    }, latest([0, 5, 10, 15, 21]));
  }
  const readerHost = document.getElementById("cnn-reader");
  if (readerHost) reader(readerHost);

  // Buttons that switch between the state machines, and states that show their details
  function tabs(host) {
    const buttons = all(host, ".controls button");
    const machines = all(host, ".machine");
    buttons.forEach((button, i) => button.addEventListener("click", () => {
      buttons.forEach((b, k) => b.setAttribute("aria-pressed", k === i));
      machines.forEach((machine, k) => machine.classList.toggle("on", k === i));
    }));
    machines.forEach((machine) => {
      const nodes = all(machine, ".node");
      const details = all(machine, ".state");
      const select = (i) => {
        nodes.forEach((node, k) => {
          node.classList.toggle("on", k === i);
          node.setAttribute("aria-pressed", k === i);
        });
        details.forEach((detail, k) => detail.classList.toggle("on", k === i));
      };
      nodes.forEach((node, i) => {
        node.setAttribute("tabindex", "0");
        node.setAttribute("role", "button");
        node.setAttribute("aria-pressed", node.classList.contains("on"));
        ["pointerenter", "click", "focus"].forEach((type) => node.addEventListener(type, () => select(i)));
      });
    });
  }
  document.querySelectorAll(".viz.tabs:not(#cnn-designs)").forEach(tabs);

  // Shows the details of the design whose point is closest to the pointer, or whose bar it is over
  function designs(host) {
    const NEAR = 40; // in units of the plot, which is 440 wide
    const plot = host.querySelector("svg");
    const nodes = all(plot, ".node");
    const steps = all(plot, ".step");
    const details = all(host, ".state");
    const points = nodes.map((node) => node.querySelector("circle")).map((c) => [c.cx.baseVal.value, c.cy.baseVal.value]);

    function select(at) {
      if (at < 0) return;
      [nodes, steps, details].forEach((list) => list.forEach((item, i) => item.classList.toggle("on", i === at)));
      nodes.forEach((node, i) => node.setAttribute("aria-pressed", i === at));
    }
    function nearest(event) {
      const over = event.target.closest(".node, .step");
      if (over) return Math.max(nodes.indexOf(over), steps.indexOf(over));
      const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(plot.getScreenCTM().inverse());
      const distances = points.map(([px, py]) => Math.hypot(px - x, py - y));
      const closest = Math.min(...distances);
      return closest <= NEAR ? distances.indexOf(closest) : -1;
    }
    plot.addEventListener("pointermove", (event) => {
      if (event.pointerType === "touch") return; // scrolling
      const i = nearest(event);
      plot.classList.toggle("near", i >= 0);
      select(i);
    });
    plot.addEventListener("click", (event) => select(nearest(event)));
    nodes.forEach((node, i) => {
      node.setAttribute("tabindex", "0");
      node.setAttribute("role", "button");
      node.setAttribute("aria-pressed", node.classList.contains("on"));
      node.addEventListener("focus", () => select(i));
    });
  }
  const designsHost = document.getElementById("cnn-designs");
  if (designsHost) designs(designsHost);

  // Pointing at a bar in the timeline highlights everything that happens to the same data.
  function timing(host, initial) {
    const bars = all(host, ".bar").map((bar) => [bar, bar.dataset.group.split(" ")]);
    const follow = (group) => bars.forEach(([bar, groups]) => bar.classList.toggle("lit", groups.includes(group)));
    for (const [bar, groups] of bars) {
      for (const type of ["pointerenter", "click"]) bar.addEventListener(type, () => follow(groups.at(-1)));
    }
    host.querySelector("svg").addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") follow(initial); });
  }
  for (const [id, initial] of [["cnn-timing", "0"], ["cnn-transfers", "image-0"]]) {
    const timeline = document.getElementById(id);
    if (timeline) timing(timeline, initial);
  }

  const hosts = ["cnn-buffers", "cnn-convolver", "cnn-writer"].map((id) => document.getElementById(id));
  if (!hosts.includes(null)) {
    fetch("/projects/cnn-accelerator/cnn-steps.json")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.statusText))))
      .then((data) => {
        buffers(hosts[0], data.rtl);
        convolver(hosts[1], data.conv, [0, 1, 2, 3, 5, 6]);
        writer(hosts[2], data.writer);
      })
      .catch((error) => {
        console.error(error);
        hosts.forEach((host) => host.querySelector(".player")?.remove());
      });
  }
