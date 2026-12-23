+++
title = "CNN accelerator"
description = "RTL and HLS implementations of a CNN layer accelerator, with cycle-by-cycle figures of how they work."
toc = true
styles = ["viewer", "figures"]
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

<figure class="viz" id="conv-demo">
<div class="controls">
<button type="button" aria-pressed="true">horizontal<span> edges</span></button>
<button type="button" aria-pressed="false">vertical<span> edges</span></button>
<button type="button" aria-pressed="false">sharpen</button>
<button type="button" aria-pressed="false">emboss</button>
</div>
<div class="pair">
<div class="stage"><img src="/img/cnn-input.webp" width="720" height="720" alt="Grayscale close-up of a cat's face."><span class="cursor" style="left:57.0312%;top:16.0156%;width:0.4883%;height:0.4883%"></span></div>
<div class="stage"><img src="/img/cnn-output.webp" width="512" height="511" alt="The same photo as an edge map: fur, eyelids, and whiskers stand out against flat grey."><span class="cursor" style="left:57.0312%;top:16.0470%;width:0.1953%;height:0.1957%"></span></div>
</div>
<div class="steps">
<div>input<div class="px"><table><tr><td class="light" style="--g: 126;">-2</td><td class="light" style="--g: 128;">0</td><td class="light" style="--g: 130;">2</td><td class="light" style="--g: 132;">4</td><td class="light" style="--g: 132;">4</td></tr><tr><td class="light" style="--g: 127;">-1</td><td class="light" style="--g: 128;">0</td><td class="light" style="--g: 129;">1</td><td class="light" style="--g: 128;">0</td><td class="light" style="--g: 131;">3</td></tr><tr><td class="light" style="--g: 129;">1</td><td class="light" style="--g: 129;">1</td><td class="light" style="--g: 130;">2</td><td class="light" style="--g: 131;">3</td><td class="light" style="--g: 132;">4</td></tr><tr><td class="light" style="--g: 126;">-2</td><td class="light" style="--g: 130;">2</td><td class="light" style="--g: 130;">2</td><td class="light" style="--g: 133;">5</td><td class="light" style="--g: 130;">2</td></tr><tr><td class="light" style="--g: 128;">0</td><td class="light" style="--g: 129;">1</td><td class="light" style="--g: 130;">2</td><td class="light" style="--g: 132;">4</td><td class="light" style="--g: 129;">1</td></tr></table><span class="window"></span></div></div>
<div class="op" aria-hidden="true"><span>×</span></div>
<div>kernel<table><tr><td>-1</td><td>-1</td><td>-1</td><td>-1</td></tr><tr><td>0</td><td>0</td><td>0</td><td>0</td></tr><tr><td>1</td><td>1</td><td>1</td><td>1</td></tr><tr><td>0</td><td>0</td><td>0</td><td>0</td></tr></table></div>
<div class="op row" aria-hidden="true"><span>=</span></div>
<div class="four">sum<table><tr><td class="on">3</td><td>0</td></tr><tr><td>7</td><td>7</td></tr></table></div>
<div class="op" aria-hidden="true"><span>→</span></div>
<div class="four">ReLU<table><tr><td class="on">3</td><td>0</td></tr><tr><td>7</td><td>7</td></tr></table></div>
<div class="op" aria-hidden="true"><span>→</span></div>
<div>average<table><tr><td class="light" style="--g: 136;">4</td></tr></table></div>
</div>
<figcaption>Click on either image to pick a pixel. Output contrast is doubled.</figcaption>
</figure>

## RTL version

The input DRAM can provide at most one byte per cycle, so reading the image takes at
least 1,048,576 cycles. The rest of the accelerator keeps up with the DRAM so that it
never has to stall, and processing the whole image only takes 140 cycles longer than
this minimum.

<figure class="viz">
<!-- figure:cnn/rtl/overview -->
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
<!-- figure:cnn/rtl/timing -->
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
<!-- figure:cnn/rtl/dram-reader -->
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
<!-- figure:cnn/rtl/row-buffers -->
<!-- player: steps="65" step="36" unit="cycle" -->
<div class="notes">
<p>Row 4 comes from DRAM at one byte per cycle. The previous pass already used rows 1 to 3, so the same columns of those come from SRAM.</p>
<p>Row 5 comes from DRAM. Rows 3 to 5 go into SRAM at the same time, since the next pass also needs them.</p>
<p>The loading buffer is full, so it passes its contents to the waiting buffer to make room for the next eight columns.</p>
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
<!-- figure:cnn/rtl/convolver -->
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
they add three to negative numbers before the shift. Small negative numbers would round
to zero anyway, so a multiplexer selects zero for them directly.

<figure class="viz">
<!-- figure:cnn/rtl/relu-pool -->
<figcaption>Grey boxes are registers.</figcaption>
</figure>

### DRAM writer

The output DRAM also only accepts eight bytes at a time, while the pooling units finish
two pixels at a time. A circular buffer collects the pixels, and a write starts once it
holds at least eight of them. Each row of results has an odd number of pixels, so the
writer adds a zero to the end of the row to make it even.

<figure class="viz" id="cnn-writer">
<!-- figure:cnn/rtl/dram-writer -->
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
<!-- figure:cnn/rtl/state-machines -->
<figcaption>Select a state to see what it does.</figcaption>
</figure>

### Summary

|                   |                 |
| ----------------- | --------------- |
| Cycles per image¹ | 1,048,716       |
| Clock period²     | 5.395 ns        |
| Time per image    | 5.7 ms          |
| Multipliers       | 32              |
| Cell area³        | 42,532 µm²      |
| SRAM              | 1,024 × 32 bits |

<small>¹ The minimum is 1,048,576.<br>
² At the slow corner.<br>
³ Not including SRAM.</small>

## HLS version

This version was scored on its cycle count multiplied by the critical path estimated by
Catapult. A smaller part of the grade was for its area compared to designs of a similar
speed. It is part of a RocketTile SoC, where a C program running on the CPU
configures a DMA controller to transfer the image and kernels from memory to the
accelerator and the results back. The CPU, DMA controller, and memory were provided for
the project and could not be changed, so the transfers limit even an instant accelerator
to a speedup of about 273×.

<figure class="viz">
<!-- figure:cnn/hls/overview -->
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
<!-- figure:cnn/hls/transfers -->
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
<!-- figure:cnn/hls/image-buffer -->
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
reduces the size of the multipliers, and the next stage combines the two products.
Adding the 16 products together takes another four stages, since each stage has at most
one adder between its registers.

<figure class="viz">
<!-- figure:cnn/hls/convolver -->
<figcaption>One of the four convolvers. Horizontal lines are pipeline registers.</figcaption>
</figure>

### ReLU and pooling

The kernel would extend past the image at the right and bottom edges, so the accelerator
sets those results to zero after the leaky ReLU.

<figure class="viz">
<!-- figure:cnn/hls/relu -->
</figure>

The sum for the average has a 22-bit carry, which takes more work to shorten. Two
carry-save adders (CSA) first reduce the four results to two numbers without carrying
between bits, and separate adders then handle the two halves of those numbers.

<figure class="viz">
<!-- figure:cnn/hls/average -->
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
<!-- figure:cnn/hls/output-buffer -->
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

A state machine controls what each iteration of the loop does. Each state has its own
flip-flop, and so does the end of each counter, which keeps the logic for the next state
short.

<figure class="viz tabs" id="cnn-hls-states">
<!-- figure:cnn/hls/state-machine -->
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
<!-- figure:cnn/hls/designs -->
<figcaption>Lower is better for all three.</figcaption>
</figure>

The estimate from Catapult is optimistic. In Design Compiler, the final design meets a
clock period of 1.3 ns at the typical corner and 3.6 ns at the slow corner.

### Summary

|                        |               |
| ---------------------- | ------------- |
| Speedup over software¹ | 263.6×        |
| Cycles per image       | ~5,850        |
| Clock period²          | 3.6 ns        |
| Time per image         | ~21 µs        |
| Multipliers            | 128 (8×4 bit) |
| Cell area³             | 111,946 µm²   |
| Image RAM              | 32 × 256 bits |

<small>¹ For 11 images at the same clock period.<br>
² At the slow corner.<br>
³ Not including the RAM.</small>

## Comparison

Both versions compute the same layer, but the RTL version applies one kernel to a
1024×1024 image and the HLS version applies eight to a 32×32 image.

|                    | RTL                 | HLS                |
| ------------------ | ------------------- | ------------------ |
| Input              | 1024×1024, 1 kernel | 32×32, 8 kernels   |
| MACs¹ per cycle    | 15.9                | ~18.4              |
| Clock period²      | 5.395 ns            | 3.6 ns             |
| Throughput         | 2.9 billion MAC/s   | ~5.1 billion MAC/s |
| Cell area³         | 42,532 µm²          | 111,946 µm²        |
| Throughput per mm² | 69 billion MAC/s    | ~46 billion MAC/s  |

<small>¹ Multiply-accumulates, on average.<br>
² From Design Compiler with the NanGate 45 nm library at the slow corner.<br>
³ Not including SRAM.</small>

Memory limits both versions, so they complete a similar number of MACs per cycle. The
HLS version is faster because of its clock, but it is also 2.6× larger, so the RTL
version makes better use of its area.

### Layout

The HLS version spends more of its area on kernels and results, since it keeps all eight
kernels and a full kernel's worth of results in registers.

<figure class="viz cells">
<!-- figure:cnn/layouts -->
<figcaption>Both are at the same scale, without SRAM.</figcaption>
</figure>

<aside class="sram-side" id="cnn-map" aria-label="Current block">
<!-- figure:cnn/rtl/map -->
</aside>

<aside class="sram-side" id="cnn-hls-map" aria-label="Current block">
<!-- figure:cnn/hls/map -->
</aside>
<script type="module" src="/js/cnn.js"></script>
<script src="/js/cnn-steps.js" defer></script>
<script type="module" src="/js/cnn-layouts.js"></script>
<script src="/js/cnn-map.js" defer></script>
