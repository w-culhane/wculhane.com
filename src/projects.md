+++
description = "Hardware and software projects by William Culhane: a full-custom SRAM, a CNN accelerator, processor verification, a Navidrome client, and a colony-picking robot."
styles = ["viewer", "figures"]
+++

# Projects

## Hardware

<h3 id="full-custom-32-bit-sram"><a href="/projects/sram/">Full-custom 32-bit SRAM</a> <span class="date">Spring 2026</span></h3>

An SRAM with one read port and one write port, designed by a team of three for a VLSI
course. We took it from transistor-level schematics through layout,
DRC/LVS, and parasitic extraction in FreePDK3, a predictive 3 nm process. It uses 8T
bit cells for read stability and reaches a minimum clock period of 72 ps in simulation
without sense amplifiers.

I designed the bit cell, matrix, and flip-flops, and did most of the integration and
transistor sizing.

<figure>
  <div class="viz" id="sram-viewer" data-page="/projects/sram/">
    <img src="/img/sram-layout.svg" width="1344" height="570" alt="Layout of the full SRAM, rotated a quarter turn, with the bit cell matrix in the center and column decoders at either end.">
    <div class="flowchart-bar">
      <button type="button" class="flowchart-btn" data-action="expand">expand</button>
      <button type="button" class="flowchart-btn" data-action="fit" disabled>fit</button>
      <output></output>
      <button type="button" class="flowchart-btn" data-action="labels" aria-pressed="true">labels</button>
    </div>
  </div>
</figure>

<h3 id="cnn-accelerator"><a href="/projects/cnn-accelerator/">CNN accelerator</a> <span class="date">2025–2026</span></h3>

An accelerator for one layer of a convolutional neural network, which runs a 4×4 kernel
over an image and then applies a leaky ReLU and 2×2 average pooling. I first wrote it in
SystemVerilog, and then a year later in SystemC for HLS. The RTL version processes a
1024×1024 image at one pixel per cycle. The HLS version is part of a RISC-V SoC and is
263.6× faster than software on the same system.

<figure class="viz" id="conv-demo">
  <div class="controls">
    <button type="button" aria-pressed="true">horizontal<span> edges</span></button>
    <button type="button" aria-pressed="false">vertical<span> edges</span></button>
    <button type="button" aria-pressed="false">sharpen</button>
    <button type="button" aria-pressed="false">emboss</button>
  </div>
  <div class="pair">
    <div class="stage"><img src="/img/cnn-input.webp" width="720" height="720" alt="Grayscale close-up of a cat's face." loading="lazy"></div>
    <div class="stage"><img src="/img/cnn-output.webp" width="512" height="511" alt="The same photo as an edge map: fur, eyelids, and whiskers stand out against flat grey." loading="lazy"></div>
  </div>
</figure>

<h3 id="lc-3-processor-verification">LC-3 processor verification <span class="date">Fall 2026</span></h3>

A UVM environment for a pipelined LC-3 processor, built with the UVM Framework by a
team of five for a verification course. Each of the six stages has a
scoreboard and reference model, and two more scoreboards check instruction
fetches and data memory accesses. The regression covers all 12 implemented
opcodes and 37,448 operand encodings. Among the bugs we found, the controller
doesn't always wait for a slow instruction fetch, so the previous instruction
can run twice.

I set up the environment structure and the coverage and test plan flow, fixed
scoreboard timing in several stages, and sped up the regression by splitting
the operand sweep into parallel jobs.

## Software

<h3 id="nytra"><a href="https://github.com/w-culhane/nytra">Nytra</a> <span class="date">2026–present</span></h3>

A desktop client for the [Navidrome](https://www.navidrome.org/) music server,
written in Rust with Dioxus and GStreamer.
It can sync an entire library for offline use, with the server transcoding to
Opus. It also has gapless playback, keyboard controls, and media key support.

## Robotics

<h3 id="colony-picking-robot"><a href="https://github.com/msudesigncpr">Colony-picking robot</a> <span class="date">2023–2024</span></h3>

A senior design project for the [Walk Lab](https://thewalklab.com/) at Montana
State, done by a team of five. The robot finds bacterial colonies in petri dishes and samples them.
Starting from an existing prototype, we stabilized the arm, redesigned
the baseplate, and added motor control, image processing, and a user interface.
It can pick 416 colonies in 40 minutes with over 95.5% sampling reliability.

I wrote the [motor control library](https://github.com/msudesigncpr/libmotorctrl),
which drives the three axes over Modbus, and most of the
[operator interface and process control](https://github.com/msudesigncpr/slate-ui).

<figure>
  <video src="/img/colony-picking.mp4" poster="/img/colony-picking.webp" width="1280" height="720" controls muted loop playsinline preload="none" aria-label="A needle descends into a petri dish and touches two bacterial colonies, one after the other."></video>
  <figcaption>Picking two colonies (stabilized, no sound).</figcaption>
</figure>

<script type="module" src="/js/sram-layout.js"></script>
<script type="module" src="/js/cnn.js"></script>
