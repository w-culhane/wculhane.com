+++
title = "32-bit SRAM"
description = "A full-custom 1R/1W SRAM in FreePDK3, with an interactive layout and schematics."
toc = true
styles = ["viewer", "figures", "/projects/sram/sram-palette.css", "/projects/sram/sram.css"]
scripts = ["/projects/sram/sram.js", "/projects/sram/sram-chip-3d.js"]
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

A [later version](#further-improvements) is faster and smaller, and uses less energy.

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

<figure class="viz sram-3d" id="sram-3d">
<!-- figure:_figures/chip-3d -->
<figcaption>The same layout in 3D, stretched to three times its height at first. The heights are from FreePDK3's extraction rules, which have one nanosheet in each transistor. They don't have the materials, so the realistic ones are typical for wires of this size.</figcaption>
</figure>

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
<!-- figure:_figures/timing case="write-read" -->

1. **Clock high.** The write column decoder starts pulling WBLn low to write a 1.
2. **Clock low.** The write word line rises and connects the cell to its bit lines. The
   cell flips just after the clock rises again.
3. **Clock high.** The read word line rises while the read bit line is held high.
4. **Clock low.** The cell holds a 1, so it pulls RBLn low. The read column decoder
   inverts that onto RBL.
5. **Clock high.** The flip-flop captures the 1 and drives it out on DR.

</div>
<div class="case" hidden>
<!-- figure:_figures/timing case="overwrite" -->

1. **Clock high.** The write column decoder pulls WBL low instead of WBLn, since it is
   writing a 0.
2. **Clock low.** The write word line rises, and the cell flips to 0.
3. **Clock high.** The read word line rises while the read bit line is held high.
4. **Clock low.** The cell holds a 0, so nothing pulls RBLn down and it stays high.
5. **Clock high.** The flip-flop captures a 0, so DR stays low.

</div>
<div class="case" hidden>
<!-- figure:_figures/timing case="other-word" -->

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
<!-- figure:_figures/timing case="same-column" -->

1. **Clock high.** The write column decoder starts pulling WBLn low while the read word
   line for row 0 rises.
2. **Clock low.** The cell on row 1 is written while the cell on row 0 pulls RBLn low.
   They share a column but not a bit line, so neither affects the other.
3. **Clock high.** The flip-flop outputs the 1 from row 0.

</div>
<div class="case" hidden>
<!-- figure:_figures/timing case="same-address" -->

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

## Further improvements

After the course, I explored how much faster and smaller the SRAM could get with the
same bit cells, using Opus 5.6 to draw and simulate the changes. The new version runs at
44 ps, uses 55% less energy, and takes up 34% less area.

<!-- figure:_figures/viewer-final -->

<figure class="viz sram-3d" id="sram-3d-final" data-layout="final">
<!-- figure:_figures/chip-3d layout="final" -->
<figcaption>Both layouts in 3D, with the same heights and materials as above.</figcaption>
</figure>

### Static decoders

<!-- figure:_figures/map lit="row_decoder_write row_decoder_read" layout="final" -->

The clocked row decoders used about half of the energy, since they pull up all eight
word lines at once and the seven that aren't selected have to be held low against their
pull-ups. Static NAND gates avoid this because they only switch when the address
changes. Each word line has a NAND gate and an inverter, and the write decoder has a
fourth input for write enable.

<!-- figure:_figures/circuit part="nand_decoder" caption="Write word line 7, one of eight. The read decoder leaves out WENBn." -->

This takes 160 transistors instead of 92, but they fit in less space, which took 14% off
the height of the layout as it is shown here. The read word line rises later, at 25 ps
after the clock edge instead of 13 ps. This costs little speed since the bit line can't
fall until the precharge turns off on the falling edge.

### Sense amplifiers

<!-- figure:_figures/map lit="sense_amp" layout="final" -->

Clocked sense amplifiers replace the output flip-flops, so that a read doesn't have to
wait for the bit line to swing all the way. When the clock rises, current from the top
PMOS splits between the input on the left and a reference on the right. The reference is
three PMOS in series that are always on, which conduct less than the input does when it
is fully on and more than it does when it is off. The cross-coupled inverters amplify
the difference, and a NOR latch holds the result while the clock is low.

<!-- figure:_figures/circuit part="sense_amp" caption="Output bit 0, one of two. CLKn is the inverted clock." -->

The NOR latch is made of two NOR gates that each take the other's output as an input.
When the sense amplifier reads, either A or B rises, which clears or sets DR0. While the
clock is low, A and B are both 0, so each gate inverts the other's output and the latch
holds its value.

<!-- figure:_figures/circuit part="nor_latch" caption="The NOR latch of output bit 0. DRn is the inverse of DR0." -->

Using a weaker transistor stack as the reference means that no reference voltage is
needed. Each sense amplifier has 22 transistors, compared to 36 in a flip-flop. The
lowest read address bit now goes through a latch, which keeps the read column decoder
from switching while the sense amplifiers are reading.

### Write drivers

<!-- figure:_figures/map lit="full_write_col_decoder_power" layout="final" -->

The original needed two copies of the write column decoder for back-to-back writes to
the same row. To flip a cell, the decoder has to pull one of the write bit lines low
while the cell's pull-up PMOS works against it. I had expected a smaller PMOS to fix
this, but it still failed in simulation. The decoder itself was too weak, since it pulls
the bit line down through two pass gates and an inverter in series. Driving each bit
line directly from a NAND gate leaves only two transistors between it and ground, and
with six fins each, a single copy can flip the cell.

<!-- figure:_figures/circuit part="write_driver" caption="Column 0, one of four. DWn0 is the inverse of DW0, and sel is 1 when writes are enabled and AW0 is 0." -->

### Bit line inverters

<!-- figure:_figures/map lit="full_read_col_decoder" layout="final" -->

The PMOS in each read bit line inverter was tripled to 12 fins, so the inverter switches
earlier as the bit line falls. With the test bench's 10 fF load on the bit line itself,
this reduced the clock period from 60 to 49 ps. With the load after the inverter, it added
1 ps.

<!-- figure:_figures/circuit part="read_path" caption="The path to output bit 0. Bit 1 uses columns 1 and 3." -->

### Results

<figure class="viz" id="sram-timing-final">
<div class="controls">
<button type="button" aria-pressed="true">write and read a 1</button>
<button type="button" aria-pressed="false">write and read a 0</button>
<button type="button" aria-pressed="false">two writes to one row</button>
<button type="button" aria-pressed="false">read and write together</button>
<button type="button" aria-pressed="false">same address</button>
</div>
<div class="case">
<!-- figure:_figures/timing case="write-read" layout="final" -->

1. **Clock high.** The write address and data arrive. The write decoders aren't clocked,
   so they start switching right away.
2. **Clock low.** The write word line rises as WBLn falls. The cell flips just after the
   clock rises again.
3. **Clock high.** The read address arrives and the read row decoder starts switching.
4. **Clock low.** The read word line rises as the precharge turns off. The cell holds a
   1, so it pulls RBLn low, and the bit line inverter raises RBL.
5. **Clock high.** The sense amplifier reads the 1 and drives it out on DR.

</div>
<div class="case" hidden>
<!-- figure:_figures/timing case="overwrite" layout="final" -->

1. **Clock high.** The write address and data arrive, this time to write a 0.
2. **Clock low.** The write word line rises as WBL falls, and the cell flips to 0 just
   after the clock rises again.
3. **Clock high.** The read address arrives and the read row decoder starts switching.
4. **Clock low.** The read word line rises. The cell holds a 0, so nothing pulls RBLn
   down and it stays high.
5. **Clock high.** The sense amplifier reads a 0, so DR stays low.

</div>
<div class="case" hidden>
<!-- figure:_figures/timing case="other-word" layout="final" -->

1. **Clock high.** The first write is to the other word on this row, so this cell’s bit
   lines stay high.
2. **Clock low.** The write word line rises, but this cell keeps its 0.
3. **Clock high.** The second write is to this cell. The row is the same, so the word
   line stays on.
4. **Clock low.** WBLn falls and the cell flips by the end of the cycle. This is the case
   that needed two write column decoders in the original.

</div>
<div class="case" hidden>
<!-- figure:_figures/timing case="same-column" layout="final" -->

1. **Clock high.** Both addresses arrive, and the row decoders start switching.
2. **Clock low.** The cell on row 0 pulls RBLn low while the cell on row 1 is written.
3. **Clock high.** The sense amplifier outputs the 1 from row 0.

</div>
<div class="case" hidden>
<!-- figure:_figures/timing case="same-address" layout="final" -->

1. **Clock high.** A write and a read of the same cell start together. The cell holds a
   1.
2. **Clock low.** The read bit line falls about 15 ps before the cell flips, so the read
   still sees the old value.
3. **Clock high.** DR shows the old 1. The next read is from the same row, so the read
   word line stays on.
4. **Clock low.** The cell now holds a 0, so RBLn stays high.
5. **Clock high.** DR falls to the new value.

</div>
<figcaption>Simulated from the new layout at its minimum clock period of 44 ps.</figcaption>
</figure>

| Delay from the start of the cycle | Original | Redesign |
| --------------------------------- | -------- | -------- |
| Write word line rises             | 45 ps    | 31–32 ps |
| Cell flips                        | 72–73 ps | 44–47 ps |
| Read word line rises              | 13 ps    | 25 ps    |
| Read bit line falls               | 42 ps    | 31 ps    |
| Inverted read bit line rises      | 58 ps    | 38 ps    |
| Output changes                    | 84–88 ps | 63–65 ps |

These are from the same sequence in both designs, each at its minimum clock period. The
output changes in the cycle after the read starts.

I simulated both extracted layouts with the same setup, using the course's test sequence
and two longer ones with more back-to-back writes. The assignment adds a 10 fF load to
each bit line. We put it on RBL, where the bit line inverter drives it. Putting it on
RBLn is a harder test, since the small transistors in the bit cell have to discharge it
themselves. The table has results for both.

|                              | Original     | Redesign     | Change |
| ---------------------------- | ------------ | ------------ | ------ |
| Minimum clock, load on RBL   | 68 ps        | 44 ps        | −35%   |
| Energy, load on RBL          | 3.72 pJ      | 1.68 pJ      | −55%   |
| Energy × delay, load on RBL  | 253 pJ·ps    | 74 pJ·ps     | −71%   |
| Minimum clock, load on RBLn  | 99 ps        | 49 ps        | −51%   |
| Energy, load on RBLn         | 4.91 pJ      | 1.66 pJ      | −66%   |
| Energy × delay, load on RBLn | 486 pJ·ps    | 81 pJ·ps     | −83%   |
| Area                         | 4.83 × 2.01 µm | 4.05 × 1.59 µm | −34% |
| Transistors                  | 560          | 560          |        |

Energy is for the course's test sequence at the minimum clock period. The new layout
passes DRC and LVS.
