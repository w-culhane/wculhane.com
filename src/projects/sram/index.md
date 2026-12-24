+++
title = "32-bit SRAM"
description = "A full-custom 1R/1W SRAM in FreePDK3, with an interactive layout and schematics."
toc = true
styles = ["viewer", "figures", "/projects/sram/sram-palette.css", "/projects/sram/sram.css"]
scripts = ["/projects/sram/sram.js"]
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
| Minimum clock period | 68 ps (14.7 GHz), simulated from the extracted layout |
| Energy               | 3.72 pJ for the full test sequence                    |
| Supply voltage       | 0.8 V                                                 |
| Area                 | 4.83 × 2.01 µm                                        |
| Transistors          | 352 NMOS, 208 PMOS                                    |

## Overview

The read and write ports each have their own row decoder and column decoder. The upper
three address bits go to the row decoder, which selects one of eight word lines, and
the lowest bit goes to the column decoder, which selects one of the two words on that
line. Output data is held in a pair of flip-flops.

<!-- figure:_figures/map -->

This map is arranged like the layout and is repeated in the sections below to show
where each component fits. Write data comes in from the left through the write column
decoder, and read data leaves on the right through the read column decoder and
flip-flops.

The layout is rotated a quarter turn to fit the page, so the word lines are vertical
and the bit lines are horizontal.

<!-- figure:_figures/viewer -->

## Bit cell

<!-- figure:_figures/map lit="cell" -->

We used a standard 8T bit cell since it has separate bit lines for reading and writing.
Reads go through a two-transistor stack that doesn't disturb the stored value, which
makes it more stable than a 6T cell. The write access transistors (M4 and M5) were
doubled to four fins to improve write speed.

<!-- figure:_figures/circuit part="cell" caption="The cell at word line 0, column 0." -->

<noscript>
<figure>
<!-- figure:_figures/bit-cell -->
</figure>
</noscript>

## Bit cell matrix

<!-- figure:_figures/map lit="matrix" -->

The matrix is eight rows of four cells. Each row shares a read and a write word line,
and each column shares a read bit line and a pair of write bit lines. Since a word is
only two bits, each row holds two words.

<!-- figure:_figures/circuit part="matrix" caption="All 32 cells." -->

## Row decoders

<!-- figure:_figures/map lit="row_decoder_write row_decoder_read" -->

Both row decoders use a NOR decoder style, where a series of NMOS transistors pull each
word line to ground unless it is selected. A clocked PMOS pulls up the line that is
left. The write decoder also has a pass transistor on each line that is controlled by
write enable, along with an NMOS that holds the line low when writes are disabled.
Write word lines rise when the clock goes low, and read word lines rise when it goes
high.

<!-- figure:_figures/circuit part="row_decoder_write" caption="Write word line 0, one of eight. The others use the inverse of some address bits." -->

## Write column decoder

<!-- figure:_figures/map lit="full_write_col_decoder_power" -->

The write column decoder connects the write data to the correct bit lines based on the
lowest write address bit. The bit lines that aren't selected are pulled to
V<sub>DD</sub>.

<!-- figure:_figures/circuit part="full_write_col_decoder_power" caption="Column 0, one of four, in the copy next to the bit cells." -->

## Read column decoder

<!-- figure:_figures/map lit="full_read_col_decoder" -->

The read bit lines are precharged while the clock is high. The bit cell reads out the
inverse of the stored value, so each bit line goes through an inverter before a pass
transistor mux connects the selected pair to the output flip-flops. There are no sense
amplifiers.

<!-- figure:_figures/circuit part="full_read_col_decoder" caption="The path to output bit 0. Bit 1 uses columns 1 and 3." -->

## Output flip-flops

<!-- figure:_figures/map lit="dflipflop" -->

Each output bit has a flip-flop, which is made of two latches that are open on opposite
clock levels. This means the output only changes on the rising edge.

<!-- figure:_figures/circuit part="dflipflop" caption="Output bit 0, one of two." -->

### Latch

Each latch is made of four NAND gates. While E is 1, the two on the left pull either Sn
or Rn low depending on D, which sets or resets the pair on the right. While E is 0, Sn
and Rn are both 1, so the pair holds its value.

<!-- figure:_figures/circuit part="latch" caption="The first latch of output bit 0. Metal 2 is hidden." -->

### Inverter

The latch enables come from the clock through two inverters, so one latch closes as the
other opens. The inverters in the column decoders use the same transistor sizes.

<!-- figure:_figures/circuit part="inverter" caption="The first clock inverter of output bit 0. Metal 2 is hidden." -->

## Read and write timing

Both halves of the clock are used, which are 34 ps each at the minimum clock period. For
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
<!-- figure:_figures/timing/write-read -->

1. **Clock high.** The write column decoder starts pulling WBLn low to write a 1.
2. **Clock low.** The write word line rises and connects the cell to its bit lines. The
   cell flips just after the clock rises again.
3. **Clock high.** The read word line rises while the read bit line is held high.
4. **Clock low.** The cell holds a 1, so it pulls RBLn low. The read column decoder
   inverts that onto RBL.
5. **Clock high.** The flip-flop captures the 1 and drives it out on DR.

</div>
<div class="case" hidden>
<!-- figure:_figures/timing/overwrite -->

1. **Clock high.** The write column decoder pulls WBL low instead of WBLn, since it is
   writing a 0.
2. **Clock low.** The write word line rises, and the cell flips to 0.
3. **Clock high.** The read word line rises while the read bit line is held high.
4. **Clock low.** The cell holds a 0, so nothing pulls RBLn down and it stays high.
5. **Clock high.** The flip-flop captures a 0, so DR stays low.

</div>
<div class="case" hidden>
<!-- figure:_figures/timing/other-word -->

1. **Clock high.** The first write is to the other word on this row, so this cell’s bit
   lines stay high.
2. **Clock low.** The write word line rises. This cell is also connected to its bit
   lines, but it keeps its 0 since they are both high.
3. **Clock high.** The second write is to this cell. Since the word line is still on,
   the write column decoder has to pull WBLn low against the cell.
4. **Clock low.** WBLn falls and the cell flips. This is the case that failed with a
   single write column decoder.

</div>
<div class="case" hidden>
<!-- figure:_figures/timing/same-column -->

1. **Clock high.** The write column decoder starts pulling WBLn low while the read word
   line for row 0 rises.
2. **Clock low.** The cell on row 1 is written while the cell on row 0 pulls RBLn low.
   They share a column but not a bit line, so neither affects the other.
3. **Clock high.** The flip-flop outputs the 1 from row 0.

</div>
<div class="case" hidden>
<!-- figure:_figures/timing/same-address -->

1. **Clock high.** A write and a read of the same cell start together. The cell holds a
   1.
2. **Clock low.** The read bit line falls about 30 ps before the cell flips, so the read
   sees the old value.
3. **Clock high.** DR shows the old 1, and the next read starts.
4. **Clock low.** The cell now holds a 0, so RBLn stays high.
5. **Clock high.** DR falls to the new value.

</div>
<figcaption>Simulated from the extracted layout at its minimum clock period of 68 ps. Every signal swings between 0 and 0.8 V.</figcaption>
</figure>

| Delay                        | Measured from | Time     |
| ---------------------------- | ------------- | -------- |
| Write word line rises        | falling edge  | 11–12 ps |
| Cell flips                   | falling edge  | 39–40 ps |
| Read word line rises         | rising edge   | 13 ps    |
| Read bit line falls          | falling edge  | 8 ps     |
| Inverted read bit line rises | falling edge  | 24 ps    |
| Output changes               | rising edge   | 16–20 ps |

These were measured from the simulations above at half the supply voltage. The cell
takes slightly longer to flip than the 34 ps that the clock is low, but the write still
works since the write word line stays on for about 23 ps after the clock rises.

## Next steps

Next I would like to find a more area-efficient solution for the write column decoder.
Back-to-back writes to the same row were failing since the decoder was too weak to flip
a cell while the word line was still on, and we got around this by putting a second copy
in parallel. This works, but it makes the whole layout about 10% longer. Changing the
sizing ratio of the internal pull-up PMOS versus the bit line drivers should allow a
single decoder to work.

Sense amplifiers could also be added to improve read speed.
