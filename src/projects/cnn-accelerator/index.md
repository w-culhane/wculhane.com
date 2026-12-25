+++
title = "CNN accelerator"
description = "RTL and HLS implementations of a CNN layer accelerator, with cycle-by-cycle figures of how they work."
toc = true
styles = ["viewer", "figures", "/projects/cnn-accelerator/cnn-palette.css", "/projects/cnn-accelerator/cnn.css"]
scripts = [
  "/projects/cnn-accelerator/cnn.js",
  "/projects/cnn-accelerator/cnn-steps.js",
  "/projects/cnn-accelerator/cnn-layouts.js",
  "/projects/cnn-accelerator/cnn-chip-3d.js",
  "/projects/cnn-accelerator/cnn-map.js",
]
+++

# CNN accelerator

This is a hardware accelerator for a single layer of a convolutional neural network. I
designed two versions of it for courses at NC State. The first is in SystemVerilog, and
the second, from a year later, is in SystemC using Catapult HLS and runs as part of a
RISC-V SoC. The RTL version processes a 1024×1024 image at one pixel per cycle, and the
HLS version is 263.6× faster than software running on the same SoC.

Both versions perform the same calculation. A 4×4 kernel slides across a grayscale
image, and each result goes through a leaky ReLU, which divides negative values by four.
Each output pixel is the average of a 2×2 block of these results.

<!-- figure:_figures/conv-demo -->

## RTL version

The input DRAM can provide at most one byte per cycle, so reading the image takes at
least 1,048,576 cycles. The rest of the accelerator keeps up with the DRAM so that it
never has to stall, and processing the whole image only takes 140 cycles longer than
this minimum.

<figure class="viz">
<!-- figure:_figures/rtl/overview -->
<figcaption>DRAM and SRAM (grey) are external.</figcaption>
</figure>

### Timing

Each output pixel depends on a 5×5 block of the image, as it is the average of four
overlapping 4×4 convolutions. The accelerator works on five rows at a time for this
reason, and moves down by two rows after each pass. Since the next pass uses three of
the same rows, those stay in SRAM so that only the two new rows have to come from DRAM.

The accelerator follows a schedule that repeats every 16 cycles, which is the time
required to read eight pixels from each of the two new rows. The other three rows come
from SRAM during this time, and the last three of the five rows go back into it for the
next pass. Each block has to finish its part within those 16 cycles.

Reading, processing, and writing a group of eight columns takes four repetitions of this
schedule. The convolvers are not able to start on a group right away, as the last blocks
in it also need columns from the next group. Each write contains the results from two
groups, so writes only occur in every other repetition.

<figure class="viz" id="cnn-timing">
<!-- figure:_figures/rtl/timing -->
<figcaption>Eight columns of the image going through the simulation. Numbers are rows.</figcaption>
</figure>

The first pass needs all five rows from DRAM, which extends the schedule to 40 cycles.
The last pass only has one new row, so its schedule is eight cycles.

### DRAM reader

The input DRAM is meant to be the only bottleneck, so the reader requests data
continuously from the start of the image to the end. A new byte arrives on every cycle
as a result, and the other blocks are large enough to keep up with this.

The DRAM returns eight bytes for each read, so the reader has to switch to a different
row every eight cycles. It calculates the address of the current column in all five rows
and uses a cycle counter to select one of them. After the first five rows, it only needs
the first two addresses.

<figure class="viz" id="cnn-reader">
<!-- figure:_figures/rtl/dram-reader -->
<!-- player: steps="27" step="8" -->
<div class="notes">
<p>The reader starts with the first eight pixels of each of the five rows, which takes eight cycles per row.</p>
<p class="on">The cycle counter starts over after all five rows, and the column moves by eight.</p>
<p>This repeats until the end of the rows.</p>
<p>The column starts over and the row moves by five. Only two rows are new after this point, so the reader only uses the first two addresses.</p>
<p>The row moves by two at the end of each pass from now on.</p>
</div>
<figcaption>The kernel takes up the first 16 bytes, so the image starts at address 16.</figcaption>
</figure>

### Row buffers

Each of the five rows has three sets of registers so that new pixels can arrive while
the convolvers are still working on the previous ones. The first set loads eight pixels
and then passes them all to the second, where they wait until there is room for them.
They then move four at a time into the working registers, which the convolvers read
from. The working registers only fill up once at the start of the image, and shift after
that.

<figure class="viz" id="cnn-buffers">
<!-- figure:_figures/rtl/row-buffers -->
<!-- player: steps="65" step="36" unit="cycle" -->
<div class="notes">
<p>Row 4 comes from DRAM at one byte per cycle. The previous pass already used rows 1 to 3, so the same columns of those come from SRAM.</p>
<p>Row 5 comes from DRAM. Rows 3 to 5 go into SRAM at the same time, since the next pass also needs them.</p>
<p>The load buffer is full, so it passes its contents to the waiting buffer to make room for the next eight columns.</p>
<p>The working buffer shifts by four columns each time the convolvers finish, and four new columns move in from the waiting buffer.</p>
<p class="on">The convolvers read two rows per cycle and need four cycles to cover all five rows. Half of them work on the outlined block, and the other half work on the block two columns over.</p>
<p>The sums of the products go through the leaky ReLU while the convolvers start on the next two results.</p>
<p>The averaged result waits in the DRAM writer until there are eight of them.</p>
<p>The DRAM writer has eight results, so it writes them to DRAM together.</p>
</div>
<figcaption>From a simulation of the RTL with the photo above.</figcaption>
</figure>

### Convolvers

Each convolver has four multipliers and processes one row of the kernel per cycle, so it
takes four cycles to produce a result. The eight convolvers are able to produce four
output pixels in eight cycles, and are idle for the other half of the schedule.

<figure class="viz" id="cnn-convolver">
<!-- figure:_figures/rtl/convolver -->
<!-- player: steps="7" step="3" -->
<div class="notes">
<p>The first row of pixels arrives along with the first row of the kernel. Faded values are left over from previous results.</p>
<p>The pipeline registers after the multipliers store the products.</p>
<p class="on">The sum of the four products starts a new total.</p>
<p>The total grows by one row per cycle.</p>
<p>The total now includes all four rows.</p>
<p>The total goes through the leaky ReLU to give the result.</p>
</div>
<figcaption>One of the eight convolvers. Each color is a row.</figcaption>
</figure>

The critical path was through the multipliers, and adding pipeline registers before and
after them reduced the clock period from 7.817 ns to 5.395 ns.

The ReLU and the pooling unit both need to divide by four and round toward zero. They
use a right shift for this, but shifting a negative number rounds it down instead, so
they add three to negative numbers before the shift.<sup><a href="#note-rounding" id="note-rounding-ref" aria-label="Note 1">1</a></sup> Small negative numbers would round
to zero anyway, so a multiplexer selects zero for them directly.

<figure class="viz">
<!-- figure:_figures/rtl/relu-pool -->
<figcaption>Grey boxes are registers.</figcaption>
</figure>

<p class="footnote" id="note-rounding"><sup><a href="#note-rounding-ref" aria-label="Back to the text">1</a></sup> Synthesis turned this into a carry, which adds one after the shift if either of the dropped bits is 1.</p>

### DRAM writer

The output DRAM also only accepts eight bytes at a time, while the pooling units finish
two pixels at a time. A circular buffer collects the pixels, and a write starts once it
holds at least eight of them. Each row of results has an odd number of pixels, so the
writer adds a zero to the end of the row to make it even.

<figure class="viz" id="cnn-writer">
<!-- figure:_figures/rtl/dram-writer -->
<!-- player: steps="13" step="9" -->
<div class="notes">
<p>The pooling units add two pixels at a time, and the writer waits until there are eight.</p>
<p>Half of the buffer is full, so the writer can start.</p>
<p>The writer copies the eight pixels to make room for new ones and sends the write command.</p>
<p>The writer sends one pixel to the DRAM per cycle, starting with the last one.</p>
<p class="on">New pixels go into the other half of the buffer in the meantime.</p>
</div>
<figcaption>Pixels from row 82 of the output above, from a simulation of the RTL.</figcaption>
</figure>

### State machines

Most of the blocks have their own small state machine instead of sharing a central
controller. The DRAM reader and buffer manager keep track of the position in the image,
while the blocks after them respond to valid signals. The first and last passes need
separate states, since there is nothing in SRAM at the start of the image and only one
row left to read at the end.

<figure class="viz tabs" id="cnn-states">
<div class="controls">
<button type="button" aria-pressed="true">dram_i_driver</button>
<button type="button" aria-pressed="false">buffer_manager</button>
<button type="button" aria-pressed="false">convolver</button>
<button type="button" aria-pressed="false">writers</button>
</div>
<!-- figure:_figures/rtl/state-machines -->
<figcaption>Select a state to see what it does.</figcaption>
</figure>

### Summary

|                              |                 |
| ---------------------------- | --------------- |
| Cycles per image<sup>a</sup> | 1,048,716       |
| Clock period<sup>b</sup>     | 5.395 ns        |
| Time per image               | 5.7 ms          |
| Multipliers                  | 32              |
| Cell area<sup>c</sup>        | 42,532 µm²      |
| SRAM                         | 1,024 × 32 bits |

<p class="footnote"><sup>a</sup> The minimum is 1,048,576.<br>
<sup>b</sup> At the slow corner.<br>
<sup>c</sup> Not including SRAM.</p>

## HLS version

This version was scored on its cycle count multiplied by the critical path estimated by
Catapult. A smaller part of the grade was for its area compared to designs of a similar
speed. It is part of a RocketTile SoC, where a C program running on the CPU
configures a DMA controller to transfer the image and kernels from memory to the
accelerator and the results back. The CPU, DMA controller, and memory were provided for
the project and could not be changed, so the transfers limit even an instant accelerator
to a speedup of about 273×.

<figure class="viz">
<!-- figure:_figures/hls/overview -->
</figure>

The accelerator is a single loop in SystemC, which Catapult pipelines so that a new
iteration starts every cycle. It computes fast enough to spend very little time waiting,
and the rest of the design effort went into reducing the clock period.

### Timing

Reading the image and kernels from memory takes about half of the time, and the
accelerator cannot start until they arrive. The DMA controller handles one transfer at a
time, so it also cannot load the next image while it writes results. This leaves the
accelerator idle for more than half of the time.

The DMA controller reads an entire transfer before it sends any of it. The accelerator
can send or receive eight bytes per cycle, so the transfers between it and the DMA
controller take very little time.

Writing the results from one kernel to memory takes 300 cycles, which is slightly less
than the 315 cycles to compute the next, so the accelerator does both at the same time.
The results from the last kernel wait until the next image has loaded, since the
accelerator is computing again by then.

<figure class="viz" id="cnn-transfers">
<!-- figure:_figures/hls/transfers -->
<figcaption>Numbers are kernels, and transfers to or from memory are blue.</figcaption>
</figure>

The DMA controller only waits about 8 cycles for the results of each kernel after the
first, so a faster accelerator would make very little difference. Memory transfers make
up 96.6% of the total time as a result, and only 1.4% is spent waiting for the
accelerator.

### Image buffer

The image is small enough to fit in a RAM on the chip. Each word of the RAM holds a full
row, which allows the accelerator to read one row every cycle. Five rows go into a band
of shift registers that moves over by two pixels each cycle, so the window for each
output pixel always comes from the same end of the band. The next band shares three of
its rows with the previous one, but the accelerator reads all five again since that only
takes five cycles.

<figure class="viz" id="cnn-band">
<!-- figure:_figures/hls/image-buffer -->
<!-- player: steps="302" step="5" unit="cycle" -->
<div class="notes">
<p class="on">The accelerator reads one row each cycle. The two registers keep the clock period short, but each row takes two more cycles to reach the band.</p>
<p>The window stays in the same place while the band shifts by two pixels each cycle. The outlines on the image show where the band and window are.</p>
<p>The next band starts two rows lower. Its first two rows are read early, while the band still has the last two windows.</p>
<p>Loading the next band only takes five more cycles as a result.</p>
<p>The same steps repeat until the band reaches the bottom of the image.</p>
</div>
</figure>

### Convolvers

The accelerator computes all four convolutions for an output pixel at once, which allows
it to finish one pixel per cycle. Splitting each kernel value into two 4-bit halves
reduces the size of the multipliers. The next stage combines the two halves of each
product and adds the products in pairs, and adding those together takes another three
stages with one adder each.<sup><a href="#note-products" id="note-products-ref" aria-label="Note 1">1</a></sup>

<figure class="viz">
<!-- figure:_figures/hls/convolver -->
<figcaption>One of the four convolvers. Horizontal lines are pipeline registers.</figcaption>
</figure>

<p class="footnote" id="note-products"><sup><a href="#note-products-ref" aria-label="Back to the text">1</a></sup> The SystemC has registers for the products before it adds them in pairs, but Catapult combined those two steps into one stage.</p>

### ReLU and pooling

The kernel would extend past the image at the right and bottom edges, so the accelerator
sets those results to zero after the leaky ReLU.

<figure class="viz">
<!-- figure:_figures/hls/relu -->
</figure>

The sum for the average has a 22-bit carry, which takes more work to shorten. Two
carry-save adders (CSA) first reduce the four results to two numbers without carrying
between bits, and separate adders then handle the two halves of those numbers.

<figure class="viz">
<!-- figure:_figures/hls/average -->
</figure>

### Output buffer

The accelerator finishes a kernel while the DMA controller is still writing the previous
one to memory, so the results need to be stored until the DMA controller is ready for
them. This only requires a buffer that is large enough for one kernel, which is 30 words
of 8 bytes. Each row has 15 results, so the accelerator adds a zero to fill the second
word.

The buffer is a shift register. The output port always reads the same word as a result,
which avoids a large multiplexer.

<figure class="viz" id="cnn-output">
<!-- figure:_figures/hls/output-buffer -->
<!-- player: steps="346" step="170" unit="cycle" -->
<div class="notes">
<p>The pipeline is empty while the first band loads.</p>
<p class="on">Each stage works on a different result, and the numbers are the columns that they belong to. Empty stages are from the cycles that load each band.</p>
<p>After the last row, it takes 13 cycles for the pipeline to empty.</p>
<p>The buffer sends one word to the DMA controller each cycle. The next kernel starts after the last word.</p>
</div>
<figcaption>One kernel, if the DMA controller never waits. Shades alternate between rows, and gray is a zero.</figcaption>
</figure>

### State machine

A state machine controls what each iteration of the loop does. Each state except `st_fl`
has its own flip-flop, and so does the end of each counter, which keeps the logic for the
next state short.

<figure class="viz tabs" id="cnn-hls-states">
<!-- figure:_figures/hls/state-machine -->
<figcaption>Select a state to see what it does. Dashed arrows are for moving between images.</figcaption>
</figure>

Each kernel takes 315 cycles to compute and at least 30 cycles to send. The ports are
non-blocking, which allows the pipeline to keep moving when the DMA controller is not
ready. The controller stays in the same state when this happens and tries again on the
next cycle.

### Design iterations

The final design came out of 58 variants, and these are the main steps that led to it.
The transfers for 11 images take at least 62,744 cycles. Once the cycle count was close to
this limit, reducing the clock period was the only way to improve the score further.

<figure class="viz tabs" id="cnn-designs">
<!-- figure:_figures/hls/designs -->
<figcaption>Lower is better for all three.</figcaption>
</figure>

The estimate from Catapult is optimistic. In Design Compiler, the final design meets a
clock period of 1.3 ns at the typical corner and 3.6 ns at the slow corner.

### Summary

|                                   |               |
| --------------------------------- | ------------- |
| Speedup over software<sup>a</sup> | 263.6×        |
| Cycles per image                  | ~5,850        |
| Clock period<sup>b</sup>          | 3.6 ns        |
| Time per image                    | ~21 µs        |
| Multipliers                       | 128 (8×4 bit) |
| Cell area<sup>c</sup>             | 111,946 µm²   |
| Image RAM                         | 32 × 256 bits |

<p class="footnote"><sup>a</sup> For 11 images at the same clock period.<br>
<sup>b</sup> At the slow corner.<br>
<sup>c</sup> Not including the RAM.</p>

## Comparison

Both versions compute the same layer, but the RTL version applies one kernel to a
1024×1024 image and the HLS version applies eight to a 32×32 image.

|                            | RTL                 | HLS                |
| -------------------------- | ------------------- | ------------------ |
| Input                      | 1024×1024, 1 kernel | 32×32, 8 kernels   |
| MACs<sup>a</sup> per cycle | 15.9                | ~18.4              |
| Clock period<sup>b</sup>   | 5.395 ns            | 3.6 ns             |
| Throughput                 | 2.9 billion MAC/s   | ~5.1 billion MAC/s |
| Cell area<sup>c</sup>      | 42,532 µm²          | 111,946 µm²        |
| Throughput per mm²         | 69 billion MAC/s    | ~46 billion MAC/s  |

<p class="footnote"><sup>a</sup> Multiply-accumulates, on average.<br>
<sup>b</sup> From Design Compiler with the NanGate 45 nm library at the slow corner.<br>
<sup>c</sup> Not including SRAM.</p>

Memory limits both versions, so they complete a similar number of MACs per cycle. The
HLS version is faster because of its clock, but it is also 2.6× larger, so the RTL
version makes better use of its area.

### Layout

The HLS version spends more of its area on kernels and results, since it keeps all eight
kernels and a full kernel's worth of results in registers. Control takes about the same area in
both, even though the RTL version has several state machines and the HLS version has one. The
areas here are about 2% larger than the cell areas above, since placement and routing adds buffers
for the clock and long wires.

<figure class="viz cells" id="cnn-layouts">
<!-- figure:_figures/layouts -->
<figcaption>Both are at the same scale, without the SRAM outside of the RTL version. The image RAM in the HLS version is an empty block of about the right size. The standard cells are from the <a href="/projects/cnn-accelerator/nangate-license.txt">NanGate Open Cell Library</a>.</figcaption>
</figure>

<figure class="viz" id="cnn-chip-3d">
<!-- figure:_figures/chip-3d -->
<figcaption>The core of each version, stretched to three times its height at first since the RTL version is 264 µm wide and only 12 µm tall. The heights are from the NanGate library's extraction rules. They don't have the materials, junctions, or spacers, so those are typical for transistors and wires of this size. The layouts don't have filler cells, so the ones here are approximate. The block in the corner of the HLS version is its image RAM.</figcaption>
</figure>

<aside class="map-side" id="cnn-map" aria-label="Current block">
<!-- figure:_figures/rtl/map -->
</aside>

<aside class="map-side" id="cnn-hls-map" aria-label="Current block">
<!-- figure:_figures/hls/map -->
</aside>
