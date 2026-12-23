+++
title = "32-bit SRAM"
description = "A full-custom 1R/1W SRAM in FreePDK3, with an interactive layout and schematics."
toc = true
styles = ["viewer", "figures"]
+++

# 32-bit SRAM

This is a 1R/1W SRAM that stores 16 two-bit words, designed for a VLSI course at NC
State. It was done in Synopsys Custom Compiler with FreePDK3, which is a predictive
3 nm process kit for teaching and research. We focused on read stability and robust
operation, with less of a focus on area.

I worked on it with Maya Mrozek and David Fort. I designed the bit cell, matrix, and
flip-flops, and did most of the integration and transistor sizing. David designed the
row decoders, and Maya designed the column decoders.

|                      |                                                       |
| -------------------- | ----------------------------------------------------- |
| Minimum clock period | 72 ps (13.9 GHz), simulated from the extracted layout |
| Energy               | 4.16 pJ for the full test sequence                    |
| Supply voltage       | 0.8 V                                                 |
| Area                 | 4.83 × 2.01 µm                                        |
| Transistors          | 352 NMOS, 208 PMOS                                    |

## Overview

The read and write ports each have their own row decoder and column decoder. The upper
three address bits go to the row decoder, which selects one of eight word lines, and
the lowest bit goes to the column decoder, which selects one of the two words on that
line. Output data is held in a pair of flip-flops.

<figure class="sram-map" data-lit=""><svg class="fig map" viewBox="0 0 324 196"></svg></figure>

This map is arranged like the layout and is repeated in the sections below to show
where each component fits. Write data comes in from the left through the write column
decoder, and read data leaves on the right through the read column decoder and
flip-flops.

The layout is rotated a quarter turn to fit the page, so the word lines are vertical
and the bit lines are horizontal.

<figure class="viz" id="sram-viewer">
<img src="/img/sram-layout.svg" width="1344" height="570" alt="Layout of the full SRAM, with the bit cell matrix in the center.">
<div class="flowchart-bar">
  <button type="button" class="flowchart-btn" data-action="expand">expand</button>
  <button type="button" class="flowchart-btn" data-action="fit" disabled>fit</button>
  <output></output>
  <button type="button" class="flowchart-btn" data-action="labels" aria-pressed="true">labels</button>
</div>
</figure>

## Bit cell

<figure class="sram-map" data-lit="cell"><svg class="fig map" viewBox="0 0 324 196"></svg></figure>

We used a standard 8T bit cell since it has separate bit lines for reading and writing.
Reads go through a two-transistor stack that doesn't disturb the stored value, which
makes it more stable than a 6T cell. The write access transistors (M4 and M5) were
doubled to four fins to improve write speed.

<figure class="viz circuit" data-part="cell">
<div class="linked">
<svg class="chip" viewBox="7647 1245 997 554"></svg>
<svg class="fig schematic" viewBox="0 0 500 266"></svg>
</div>
<div class="controls types"><span class="legend"><span class="key nmos"></span>NMOS</span><span class="legend"><span class="key pmos"></span>PMOS</span></div>
<output>The cell at word line 0, column 0.</output>
</figure>

<noscript>
<figure>
<!-- figure:sram/bit-cell -->
</figure>
</noscript>

## Bit cell matrix

<figure class="sram-map" data-lit="matrix"><svg class="fig map" viewBox="0 0 324 196"></svg></figure>

The matrix is eight rows of four cells. Each row shares a read and a write word line,
and each column shares a read bit line and a pair of write bit lines. Since a word is
only two bits, each row holds two words.

<figure class="viz circuit" data-part="matrix">
<div class="linked">
<svg class="chip" viewBox="1932 1245 6695 1814"></svg>
<svg class="fig schematic" viewBox="0 0 500 276"></svg>
</div>
<output>All 32 cells.</output>
</figure>

## Row decoders

<figure class="sram-map" data-lit="row_decoder_write row_decoder_read"><svg class="fig map" viewBox="0 0 324 196"></svg></figure>

Both row decoders use a NOR decoder style, where a series of NMOS transistors pull each
word line to ground unless it is selected. A clocked PMOS pulls up the line that is
left. The write decoder also has a pass transistor on each line that is controlled by
write enable, along with an NMOS that holds the line low when writes are disabled.
Write word lines rise when the clock goes low, and read word lines rise when it goes
high.

<figure class="viz circuit" data-part="row_decoder_write">
<div class="linked">
<svg class="chip" viewBox="7547 517 1199 666"></svg>
<svg class="fig schematic" viewBox="0 0 500 250"></svg>
</div>
<div class="controls types"><span class="legend"><span class="key nmos"></span>NMOS</span><span class="legend"><span class="key pmos"></span>PMOS</span></div>
<output>Write word line 0, one of eight. The others use the inverse of some address bits.</output>
</figure>

## Write column decoder

<figure class="sram-map" data-lit="full_write_col_decoder_power"><svg class="fig map" viewBox="0 0 324 196"></svg></figure>

The write column decoder connects the write data to the correct bit lines based on the
lowest write address bit. The bit lines that aren't selected are pulled to
V<sub>DD</sub>.

<figure class="viz circuit" data-part="full_write_col_decoder_power">
<div class="linked">
<svg class="chip" viewBox="970 1264 1081 601"></svg>
<svg class="fig schematic" viewBox="0 0 500 276"></svg>
</div>
<div class="controls types"><span class="legend"><span class="key nmos"></span>NMOS</span><span class="legend"><span class="key pmos"></span>PMOS</span></div>
<output>Column 0, one of four, in the copy next to the bit cells.</output>
</figure>

## Read column decoder

<figure class="sram-map" data-lit="full_read_col_decoder"><svg class="fig map" viewBox="0 0 324 196"></svg></figure>

The read bit lines are precharged while the clock is high. The bit cell reads out the
inverse of the stored value, so each bit line goes through an inverter before a pass
transistor mux connects the selected pair to the output flip-flops. There are no sense
amplifiers.

<figure class="viz circuit" data-part="full_read_col_decoder">
<div class="linked">
<svg class="chip" viewBox="8325 1273 896 498"></svg>
<svg class="fig schematic" viewBox="0 0 500 226"></svg>
</div>
<div class="controls types"><span class="legend"><span class="key nmos"></span>NMOS</span><span class="legend"><span class="key pmos"></span>PMOS</span></div>
<output>The path to output bit 0. Bit 1 uses columns 1 and 3.</output>
</figure>

## Output flip-flops

<figure class="sram-map" data-lit="dflipflop"><svg class="fig map" viewBox="0 0 324 196"></svg></figure>

Each output bit has a flip-flop, which is made of two latches that are open on opposite
clock levels. This means the output only changes on the rising edge.

<figure class="viz circuit" data-part="dflipflop">
<div class="linked">
<svg class="chip" viewBox="8178 937 2257 1254"></svg>
<svg class="fig schematic" viewBox="0 0 500 190"></svg>
</div>
<output>Output bit 0, one of two.</output>
</figure>

### Latch

Each latch is made of four NAND gates. While E is 1, the two on the left pull either Sn
or Rn low depending on D, which sets or resets the pair on the right. While E is 0, Sn
and Rn are both 1, so the pair holds its value.

<figure class="viz circuit" data-part="latch">
<div class="linked">
<svg class="chip" viewBox="8783 1609 1048 582"></svg>
<svg class="fig schematic" viewBox="0 0 500 382"></svg>
</div>
<div class="controls types"><span class="legend"><span class="key nmos"></span>NMOS</span><span class="legend"><span class="key pmos"></span>PMOS</span></div>
<output>The first latch of output bit 0.</output>
</figure>

### Inverter

The latch enables come from the clock through two inverters, so one latch closes as the
other opens. The inverters in the column decoders use the same transistor sizes.

<figure class="viz circuit" data-part="inverter">
<div class="linked">
<svg class="chip" viewBox="8928 1441 443 246"></svg>
<svg class="fig schematic" viewBox="0 0 500 150"></svg>
</div>
<div class="controls types"><span class="legend"><span class="key nmos"></span>NMOS</span><span class="legend"><span class="key pmos"></span>PMOS</span></div>
<output>The first clock inverter of output bit 0.</output>
</figure>

## Read and write timing

Both halves of the clock are used, which are 36 ps each at the minimum clock period. For
a write, the bit lines are set up while the clock is high, and the word line turns on
when it goes low. For a read, the word line turns on while the clock is high, the cell
drives the bit line when it goes low, and the output changes on the next rising edge.
The ports are independent, so a read and a write can happen in the same cycle.

<figure class="viz" id="sram-timing">
<div class="controls">
<button type="button" aria-pressed="true">write and read a 1</button>
<button type="button" aria-pressed="false">write and read a 0</button>
<button type="button" aria-pressed="false">two writes to one row</button>
<button type="button" aria-pressed="false">read and write together</button>
<button type="button" aria-pressed="false">same address</button>
</div>
<div class="case">
<!-- figure:sram/write-read -->
<ol>
<li class="on"><strong>Clock high.</strong> The write column decoder starts pulling WBLn low to write a 1.</li>
<li><strong>Clock low.</strong> The write word line rises and connects the cell to its bit lines. The cell flips just after the clock rises again.</li>
<li><strong>Clock high.</strong> The read word line rises while the read bit line is held high.</li>
<li><strong>Clock low.</strong> The cell holds a 1, so it pulls RBLn low. The read column decoder inverts that onto RBL.</li>
<li><strong>Clock high.</strong> The flip-flop captures the 1 and drives it out on DR.</li>
</ol>
</div>
<div class="case" hidden>
<!-- figure:sram/overwrite -->
<ol>
<li><strong>Clock high.</strong> The write column decoder pulls WBL low instead of WBLn, since it is writing a 0.</li>
<li><strong>Clock low.</strong> The write word line rises, and the cell flips to 0.</li>
<li><strong>Clock high.</strong> The read word line rises while the read bit line is held high.</li>
<li><strong>Clock low.</strong> The cell holds a 0, so nothing pulls RBLn down and it stays high.</li>
<li><strong>Clock high.</strong> The flip-flop captures a 0, so DR stays low.</li>
</ol>
</div>
<div class="case" hidden>
<!-- figure:sram/other-word -->
<ol>
<li><strong>Clock high.</strong> The first write is to the other word on this row, so this cell’s bit lines stay high.</li>
<li><strong>Clock low.</strong> The write word line rises. This cell is also connected to its bit lines, but it keeps its 0 since they are both high.</li>
<li><strong>Clock high.</strong> The second write is to this cell. Since the word line is still on, the write column decoder has to pull WBLn low against the cell.</li>
<li><strong>Clock low.</strong> WBLn falls and the cell flips. This is the case that failed with a single write column decoder.</li>
</ol>
</div>
<div class="case" hidden>
<!-- figure:sram/same-column -->
<ol>
<li><strong>Clock high.</strong> The write column decoder starts pulling WBLn low while the read word line for row 0 rises.</li>
<li><strong>Clock low.</strong> The cell on row 1 is written while the cell on row 0 pulls RBLn low. They share a column but not a bit line, so neither affects the other.</li>
<li><strong>Clock high.</strong> The flip-flop outputs the 1 from row 0.</li>
</ol>
</div>
<div class="case" hidden>
<!-- figure:sram/same-address -->
<ol>
<li><strong>Clock high.</strong> A write and a read of the same cell start together. The cell holds a 1.</li>
<li><strong>Clock low.</strong> The read bit line falls about 30 ps before the cell flips, so the read sees the old value.</li>
<li><strong>Clock high.</strong> DR shows the old 1, and the next read starts.</li>
<li><strong>Clock low.</strong> The cell now holds a 0, so RBLn stays high.</li>
<li><strong>Clock high.</strong> DR falls to the new value.</li>
</ol>
</div>
<figcaption>Simulated from the extracted layout. Every signal swings between 0 and 0.8 V.</figcaption>
</figure>

| Delay                        | Measured from | Time     |
| ---------------------------- | ------------- | -------- |
| Write word line rises        | falling edge  | 11–12 ps |
| Cell flips                   | falling edge  | 37–38 ps |
| Read word line rises         | rising edge   | 13–14 ps |
| Read bit line falls          | falling edge  | 8 ps     |
| Inverted read bit line rises | falling edge  | 24 ps    |
| Output changes               | rising edge   | 16–20 ps |

These were measured from the simulations above at half the supply voltage. The cell
takes slightly longer to flip than the 36 ps that the clock is low, but the write still
works since the write word line stays on for about 23 ps after the clock rises.

## Next steps

Next I would like to find a more area-efficient solution for the write column decoder.
Back-to-back writes to the same row were failing since the decoder was too weak to flip
a cell while the word line was still on, and we got around this by putting a second copy
in parallel. This works, but it makes the whole layout about 10% longer. Changing the
sizing ratio of the internal pull-up PMOS versus the bit line drivers should allow a
single decoder to work.

Sense amplifiers could also be added to improve read speed.

<script type="module" src="/js/sram.js"></script>
