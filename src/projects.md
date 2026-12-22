+++
description = "Hardware projects by William Culhane, including a full-custom SRAM."
+++

# Projects

## Hardware

### Full-custom 32-bit SRAM

<p class="project-meta">Spring 2026 &middot; team of three &middot; Synopsys Custom Compiler, FreePDK3 &middot; <a href="/projects/sram/">details</a></p>

An SRAM with one read port and one write port, taken from transistor-level
schematics through layout, DRC/LVS, and parasitic extraction. It uses 8T bit cells for read stability and
reaches a minimum clock period of 72 ps in simulation without sense amplifiers.

I designed the bit cell, matrix, and flip-flops, and did most of the integration and
transistor sizing.

<figure>
  <div class="viz" id="sram-viewer" data-page="/projects/sram/"><img src="/img/sram-layout.svg" width="1344" height="570" alt="Layout of the full SRAM, rotated a quarter turn, with the bit cell matrix in the center and column decoders at either end."></div>
  <figcaption>Full layout, rotated 90°: 560 transistors in about 4.8 × 2.0 µm.</figcaption>
</figure>

<script src="/js/sram.js" defer></script>
