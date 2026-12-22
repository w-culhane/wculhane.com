+++
description = "Hardware and software projects by William Culhane: a full-custom SRAM, a Navidrome client, and a colony-picking robot."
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

<script src="/js/sram.js" defer></script>
