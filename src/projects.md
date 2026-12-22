+++
description = "Hardware projects by William Culhane, including a full-custom SRAM."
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

<script src="/js/sram.js" defer></script>
