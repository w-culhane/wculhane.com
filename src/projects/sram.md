+++
title = "32-bit SRAM"
description = "A full-custom 1R/1W SRAM in FreePDK3, with an interactive layout and schematics."
+++

# 32-bit SRAM

This is a 1R/1W SRAM that stores 16 two-bit words, designed for a VLSI course at NC
State. It was done in Synopsys Custom Compiler with FreePDK3, which is a predictive
3 nm process kit for teaching and research. We focused on read stability and robust
operation, with less of a focus on area.

I worked on it with Maya Mrozek and David Fort. I designed the bit cell, matrix, and
flip-flops, and did most of the integration and transistor sizing. David designed the
row decoders, and Maya designed the column decoders.

| | |
|---|---|
| Minimum clock period | 72 ps (13.9 GHz), simulated from the extracted layout |
| Energy | 4.16 pJ for the full test sequence |
| Supply voltage | 0.8 V |
| Area | 4.83 × 2.01 µm |
| Transistors | 352 NMOS, 208 PMOS |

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
<svg class="fig" viewBox="0 0 690 276" role="img" aria-label="Schematic of the 8T bit cell: two cross-coupled inverters, two write access transistors, and a two-transistor read stack.">
<path d="M60 34H440" class="sch"/>
<text x="52" y="38" class="strong" text-anchor="end">WWL</text>
<path d="M60 14H590" class="sch"/>
<text x="52" y="18" class="strong" text-anchor="end">RWL</text>
<path d="M223 68H247M235 68V80" class="sch"/>
<path d="M235 80V91H243V109H235V120" class="sch pmos"/>
<path d="M248 90V110" class="sch pmos"/>
<circle cx="253.5" cy="100" r="5" class="sch pmos"/>
<path d="M258.5 100H265" class="sch"/>
<path d="M235 190V201H243V219H235V230" class="sch nmos"/>
<path d="M248 200V220" class="sch nmos"/>
<path d="M248 210H265" class="sch"/>
<path d="M235 120V190" class="sch"/>
<path d="M235 230V240M225 240H245M229 244H241M233 248H237" class="sch"/>
<path d="M353 68H377M365 68V80" class="sch"/>
<path d="M365 80V91H357V109H365V120" class="sch pmos"/>
<path d="M352 90V110" class="sch pmos"/>
<circle cx="346.5" cy="100" r="5" class="sch pmos"/>
<path d="M341.5 100H335" class="sch"/>
<path d="M365 190V201H357V219H365V230" class="sch nmos"/>
<path d="M352 200V220" class="sch nmos"/>
<path d="M352 210H335" class="sch"/>
<path d="M365 120V190" class="sch"/>
<path d="M365 230V240M355 240H375M359 244H371M363 248H367" class="sch"/>
<path d="M265 100V210" class="sch"/>
<path d="M335 100V210" class="sch"/>
<path d="M265 145H365" class="sch"/>
<circle cx="265" cy="145" r="3" class="dot"/>
<circle cx="365" cy="145" r="3" class="dot"/>
<path d="M235 168H335" class="sch"/>
<circle cx="235" cy="168" r="3" class="dot"/>
<circle cx="335" cy="168" r="3" class="dot"/>
<text x="227" y="164" class="muted" text-anchor="end">Qn</text>
<text x="373" y="176" class="muted" text-anchor="start">Q</text>
<path d="M128 155H141V147H159V155H172" class="sch nmos"/>
<path d="M140 142H160" class="sch nmos"/>
<path d="M150 142V127" class="sch"/>
<path d="M172 155H235" class="sch"/>
<circle cx="235" cy="155" r="3" class="dot"/>
<path d="M150 127V34" class="sch"/>
<circle cx="150" cy="34" r="3" class="dot"/>
<path d="M128 155H95V250" class="sch"/>
<text x="95" y="266" class="strong" text-anchor="middle">WBLn</text>
<path d="M418 155H431V147H449V155H462" class="sch nmos"/>
<path d="M430 142H450" class="sch nmos"/>
<path d="M440 142V127" class="sch"/>
<path d="M365 155H418" class="sch"/>
<circle cx="365" cy="155" r="3" class="dot"/>
<path d="M440 127V34" class="sch"/>
<path d="M462 155H505V250" class="sch"/>
<text x="505" y="266" class="strong" text-anchor="middle">WBL</text>
<path d="M620 100V111H612V129H620V140" class="sch nmos"/>
<path d="M607 110V130" class="sch nmos"/>
<path d="M607 120H590" class="sch"/>
<path d="M590 120V14" class="sch"/>
<path d="M620 170V181H612V199H620V210" class="sch nmos"/>
<path d="M607 180V200" class="sch nmos"/>
<path d="M607 190H590" class="sch"/>
<path d="M620 140V170" class="sch"/>
<path d="M620 210V220M610 220H630M614 224H626M618 228H622" class="sch"/>
<path d="M365 190V185H400V228H575V190H590" class="sch"/>
<circle cx="365" cy="185" r="3" class="dot"/>
<path d="M620 100V78H665V250" class="sch"/>
<text x="665" y="266" class="strong" text-anchor="middle">RBLn</text>
<text x="150" y="176" class="muted" text-anchor="middle">M4</text>
<text x="440" y="176" class="muted" text-anchor="middle">M5</text>
</svg>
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
<div class="controls types"><span class="legend"><span class="key nmos"></span>NMOS</span><span class="legend"><span class="key pmos"></span>PMOS</span></div>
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
<div class="controls types"><span class="legend"><span class="key nmos"></span>NMOS</span><span class="legend"><span class="key pmos"></span>PMOS</span></div>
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
<svg class="fig timing" viewBox="0 0 480 350" role="img" aria-label="Simulated waveforms. A 1 is written to a cell and read back on the next cycle. The steps are listed below.">
<text x="176.2" y="12" class="strong" text-anchor="middle">write a 1</text>
<text x="348.4" y="12" class="strong" text-anchor="middle">read it back</text>
<g class="stage-band on" data-blocks="full_write_col_decoder_power"><rect x="107.2" y="18" width="68.0" height="298"/><text x="141.2" y="32" text-anchor="middle">1</text></g>
<g class="stage-band" data-blocks="row_decoder_write access"><rect x="175.2" y="18" width="70.1" height="298"/><text x="210.2" y="32" text-anchor="middle">2</text></g>
<g class="stage-band" data-blocks="row_decoder_read"><rect x="245.2" y="18" width="68.2" height="298"/><text x="279.3" y="32" text-anchor="middle">3</text></g>
<g class="stage-band" data-blocks="access full_read_col_decoder"><rect x="313.4" y="18" width="70.3" height="298"/><text x="348.5" y="32" text-anchor="middle">4</text></g>
<g class="stage-band" data-blocks="dflipflop"><rect x="383.7" y="18" width="68.0" height="298"/><text x="417.7" y="32" text-anchor="middle">5</text></g>
<path d="M88 64H472" class="grid"/><text x="80" y="57.0" text-anchor="end">clock</text><path d="M88.0 64.0L94.9 64.3L96.4 63.8L108.2 52.0L111.6 48.9L116.3 45.7L121.0 43.7L124.5 43.0L135.4 42.2L163.8 41.8L164.9 42.1L165.9 42.7L170.7 48.4L174.4 52.2L177.7 55.1L181.5 57.8L187.3 60.9L190.4 62.1L194.5 63.1L199.6 63.7L233.7 64.2L235.5 63.1L243.9 54.4L249.5 49.2L254.3 45.7L258.1 44.0L262.0 43.1L272.8 42.2L302.1 41.8L303.2 42.1L304.1 42.7L311.1 50.6L316.6 55.7L321.5 58.8L325.7 60.9L328.7 62.1L333.5 63.2L339.6 63.8L367.3 64.0L371.4 64.3L372.4 64.1L373.8 63.1L383.5 53.1L388.6 48.5L392.5 45.8L396.3 44.1L400.4 43.1L409.5 42.2L440.7 41.8L442.3 42.7L450.6 52.0L454.1 55.1L456.5 57.0L464.5 61.3L468.3 62.6L472.0 63.3" class="trace-clk"/>
<path d="M88 99H472" class="grid"/><text x="80" y="92.0" text-anchor="end">WWL</text><path d="M88.0 99.0L179.7 98.8L182.8 97.8L186.7 95.5L199.6 86.0L203.4 83.4L208.4 80.8L212.6 79.3L218.1 78.2L226.3 77.5L257.4 76.7L259.5 76.9L261.3 77.6L267.1 82.0L271.1 84.0L289.2 87.8L295.6 90.2L307.8 96.0L311.9 97.2L316.6 98.0L326.9 98.6L346.1 98.9L472.0 99.0" class="trace-w"/>
<path d="M88 134H472" class="grid"/><text x="80" y="127.0" text-anchor="end">WBLn</text><path d="M88.0 112.0L131.0 112.1L154.8 112.9L162.5 114.5L189.2 122.5L204.5 125.8L215.3 126.5L246.6 126.4L249.7 126.9L260.0 129.7L265.8 130.3L270.6 130.0L287.2 127.8L299.2 126.9L302.2 126.3L307.8 123.9L318.4 117.1L322.5 114.8L326.9 113.2L332.2 112.4L349.6 112.0L472.0 112.0" class="trace-w"/>
<path d="M88 169H472" class="grid"/><text x="80" y="162.0" text-anchor="end">stored bit</text><path d="M88.0 169.0L178.9 169.0L189.2 168.9L193.4 168.5L212.6 165.1L235.0 163.0L241.2 161.8L243.9 160.5L246.4 158.2L249.2 154.1L251.7 149.7L253.0 148.1L254.3 147.4L256.3 147.1L472.0 147.0" class="trace-q"/>
<path d="M88 204H472" class="grid"/><text x="80" y="197.0" text-anchor="end">RWL</text><path d="M88.0 204.0L115.1 204.0L129.2 202.6L136.1 202.3L169.7 202.2L177.7 202.5L189.8 204.0L256.8 204.0L262.3 203.1L263.6 202.4L264.9 201.3L266.3 199.2L267.9 196.4L273.4 184.8L274.6 183.2L276.1 182.3L279.5 181.9L321.2 181.9L328.1 182.1L343.8 183.3L390.7 183.7L396.3 182.3L397.5 182.7L398.6 183.5L400.4 185.9L401.3 187.6L402.4 190.3L404.9 197.7L405.7 199.8L406.8 201.4L407.9 202.0L411.4 202.2L449.6 202.2L455.2 202.6L464.5 203.9L472.0 204.0" class="trace-r"/>
<path d="M88 239H472" class="grid"/><text x="80" y="232.0" text-anchor="end">RBLn</text><path d="M88.0 217.1L115.6 217.3L130.4 217.0L239.9 217.1L254.3 217.3L265.3 216.7L276.8 218.5L317.8 218.7L321.0 219.2L323.1 220.3L325.1 222.2L330.3 229.2L333.5 232.7L337.0 235.4L341.6 237.3L346.1 238.1L353.9 238.6L390.0 239.0L392.5 238.8L395.1 237.8L398.2 235.8L401.0 233.2L402.4 231.4L403.3 229.7L404.3 227.5L406.8 221.1L407.7 219.1L408.8 217.7L410.1 217.2L415.0 216.9L472.0 217.3" class="trace-r"/>
<path d="M88 274H472" class="grid"/><text x="80" y="267.0" text-anchor="end">RBL</text><path d="M88.0 274.0L328.1 273.9L332.7 273.2L338.6 271.5L369.0 259.4L380.7 255.3L390.4 253.2L402.4 252.4L408.5 252.9L449.6 263.0L472.0 267.9" class="trace-r"/>
<path d="M88 309H472" class="grid"/><text x="80" y="302.0" text-anchor="end">DR</text><path d="M88.0 309.0L329.8 308.8L397.5 309.0L403.3 309.4L406.2 308.5L407.7 307.5L409.1 305.9L411.9 301.8L418.7 289.9L419.8 288.5L421.6 287.5L423.7 287.2L432.1 287.0L465.7 286.9L472.0 287.1" class="trace-r"/>
<text x="107.2" y="330" class="muted" text-anchor="middle">0</text>
<text x="203.2" y="330" class="muted" text-anchor="middle">50</text>
<text x="299.2" y="330" class="muted" text-anchor="middle">100</text>
<text x="395.2" y="330" class="muted" text-anchor="middle">150</text>
<text x="280.0" y="345" class="muted" text-anchor="middle">ps</text></svg>
<ol>
<li class="on"><strong>Clock high.</strong> The write column decoder starts pulling WBLn low to write a 1.</li>
<li><strong>Clock low.</strong> The write word line rises and connects the cell to its bit lines. The cell flips just after the clock rises again.</li>
<li><strong>Clock high.</strong> The read word line rises while the read bit line is held high.</li>
<li><strong>Clock low.</strong> The cell holds a 1, so it pulls RBLn low. The read column decoder inverts that onto RBL.</li>
<li><strong>Clock high.</strong> The flip-flop captures the 1 and drives it out on DR.</li>
</ol>
</div>
<div class="case" hidden>
<svg class="fig timing" viewBox="0 0 480 350" role="img" aria-label="Simulated waveforms. A 0 is written over a 1 and read back on the next cycle. The steps are listed below.">
<text x="176.2" y="12" class="strong" text-anchor="middle">write a 0</text>
<text x="348.4" y="12" class="strong" text-anchor="middle">read it back</text>
<g class="stage-band" data-blocks="full_write_col_decoder_power"><rect x="107.2" y="18" width="68.0" height="298"/><text x="141.2" y="32" text-anchor="middle">1</text></g>
<g class="stage-band" data-blocks="row_decoder_write access"><rect x="175.2" y="18" width="70.1" height="298"/><text x="210.2" y="32" text-anchor="middle">2</text></g>
<g class="stage-band" data-blocks="row_decoder_read"><rect x="245.2" y="18" width="68.2" height="298"/><text x="279.3" y="32" text-anchor="middle">3</text></g>
<g class="stage-band" data-blocks="access full_read_col_decoder"><rect x="313.4" y="18" width="70.3" height="298"/><text x="348.5" y="32" text-anchor="middle">4</text></g>
<g class="stage-band" data-blocks="dflipflop"><rect x="383.7" y="18" width="68.0" height="298"/><text x="417.7" y="32" text-anchor="middle">5</text></g>
<path d="M88 64H472" class="grid"/><text x="80" y="57.0" text-anchor="end">clock</text><path d="M88.0 64.0L94.9 64.3L96.4 63.8L108.2 52.0L111.6 48.9L116.6 45.5L121.0 43.7L124.5 43.0L135.5 42.2L163.8 41.8L164.9 42.1L165.9 42.7L170.7 48.4L174.4 52.2L177.7 55.1L181.2 57.7L186.7 60.6L189.8 61.9L193.9 63.0L198.7 63.6L233.7 64.2L235.5 63.1L243.9 54.4L249.6 49.1L254.1 45.9L258.2 44.0L262.0 43.1L272.8 42.2L302.1 41.8L303.2 42.1L304.1 42.7L311.2 50.8L316.6 55.7L321.5 58.7L325.6 60.9L328.7 62.1L332.8 63.1L338.7 63.7L367.5 64.0L371.3 64.3L372.6 64.0L373.8 63.1L382.7 53.9L388.5 48.6L392.8 45.6L396.7 43.9L400.1 43.1L409.8 42.2L440.7 41.8L442.3 42.7L450.6 52.0L454.1 55.1L456.7 57.1L464.6 61.4L468.5 62.6L472.0 63.3" class="trace-clk"/>
<path d="M88 99H472" class="grid"/><text x="80" y="92.0" text-anchor="end">WWL</text><path d="M88.0 99.0L157.1 99.0L179.7 99.6L182.8 98.7L187.3 96.1L200.4 86.2L204.5 83.5L208.7 81.2L213.8 79.3L219.2 78.2L225.8 77.6L257.5 76.7L259.6 76.9L261.4 77.6L267.3 82.3L271.2 84.2L274.7 85.2L284.3 86.7L289.5 88.0L295.8 90.4L308.0 96.3L311.6 97.4L316.0 98.0L324.2 98.5L348.6 98.9L472.0 99.0" class="trace-w"/>
<path d="M88 134H472" class="grid"/><text x="80" y="127.0" text-anchor="end">WBL</text><path d="M88.0 112.0L126.6 112.1L153.8 112.9L162.5 114.7L189.2 122.8L204.5 126.0L215.1 126.8L248.2 126.4L251.4 126.9L262.7 129.9L270.1 131.3L281.9 132.4L295.8 133.0L301.3 132.4L306.1 130.8L310.7 128.2L323.0 119.6L328.7 116.0L333.5 113.8L338.7 112.6L345.4 112.2L357.0 112.0L472.0 112.0" class="trace-w"/>
<path d="M88 169H472" class="grid"/><text x="80" y="162.0" text-anchor="end">stored bit</text><path d="M88.0 147.0L198.7 146.9L204.5 147.1L232.1 151.4L239.0 152.9L242.1 154.0L244.9 155.6L247.2 157.8L251.4 163.1L253.2 164.7L254.8 165.6L264.6 167.3L275.7 168.0L305.7 169.0L472.0 169.0" class="trace-q"/>
<path d="M88 204H472" class="grid"/><text x="80" y="197.0" text-anchor="end">RWL</text><path d="M88.0 204.0L115.2 204.0L129.2 202.6L136.2 202.3L169.7 202.2L177.7 202.5L189.8 204.0L255.9 204.1L261.7 203.3L263.4 202.6L264.6 201.6L265.9 199.8L267.6 196.9L272.5 186.6L273.7 184.5L275.0 182.9L276.9 182.1L337.0 181.6L391.1 181.7L394.5 181.4L396.0 181.6L397.1 182.2L398.7 183.6L399.8 185.1L400.8 186.9L401.8 189.3L404.5 197.3L405.4 199.9L406.2 201.1L407.3 201.9L410.7 202.2L449.6 202.2L455.2 202.6L464.6 203.9L472.0 204.0" class="trace-r"/>
<path d="M88 239H472" class="grid"/><text x="80" y="232.0" text-anchor="end">RBLn</text><path d="M88.0 217.1L115.5 217.3L130.4 217.0L239.9 217.0L254.4 217.3L265.1 216.7L271.4 217.4L310.2 217.0L391.1 217.4L414.6 216.8L472.0 217.0" class="trace-r"/>
<path d="M88 274H472" class="grid"/><text x="80" y="267.0" text-anchor="end">RBL</text><path d="M88.0 274.0L472.0 274.0" class="trace-r"/>
<path d="M88 309H472" class="grid"/><text x="80" y="302.0" text-anchor="end">DR</text><path d="M88.0 309.0L472.0 308.9" class="trace-r"/>
<text x="107.2" y="330" class="muted" text-anchor="middle">0</text>
<text x="203.2" y="330" class="muted" text-anchor="middle">50</text>
<text x="299.2" y="330" class="muted" text-anchor="middle">100</text>
<text x="395.2" y="330" class="muted" text-anchor="middle">150</text>
<text x="280.0" y="345" class="muted" text-anchor="middle">ps</text></svg>
<ol>
<li><strong>Clock high.</strong> The write column decoder pulls WBL low instead of WBLn, since it is writing a 0.</li>
<li><strong>Clock low.</strong> The write word line rises, and the cell flips to 0.</li>
<li><strong>Clock high.</strong> The read word line rises while the read bit line is held high.</li>
<li><strong>Clock low.</strong> The cell holds a 0, so nothing pulls RBLn down and it stays high.</li>
<li><strong>Clock high.</strong> The flip-flop captures a 0, so DR stays low.</li>
</ol>
</div>
<div class="case" hidden>
<svg class="fig timing" viewBox="0 0 480 210" role="img" aria-label="Simulated waveforms. The other word on the row is written, and then a 1 is written to this cell. The steps are listed below.">
<text x="183.4" y="12" class="strong" text-anchor="middle">write next to it</text>
<text x="332.7" y="12" class="strong" text-anchor="middle">write a 1</text>
<g class="stage-band" data-blocks="full_write_col_decoder_power"><rect x="108.8" y="18" width="73.5" height="158"/><text x="145.5" y="32" text-anchor="middle">1</text></g>
<g class="stage-band" data-blocks="row_decoder_write access"><rect x="182.2" y="18" width="75.8" height="158"/><text x="220.1" y="32" text-anchor="middle">2</text></g>
<g class="stage-band" data-blocks="full_write_col_decoder_power"><rect x="258.0" y="18" width="73.7" height="158"/><text x="294.8" y="32" text-anchor="middle">3</text></g>
<g class="stage-band" data-blocks="row_decoder_write access"><rect x="331.7" y="18" width="75.8" height="158"/><text x="369.6" y="32" text-anchor="middle">4</text></g>
<path d="M88 64H472" class="grid"/><text x="80" y="57.0" text-anchor="end">clock</text><path d="M88.0 64.0L95.4 64.3L97.0 63.8L111.9 50.2L116.1 47.1L120.2 44.9L126.4 43.1L138.0 42.3L170.8 41.9L172.5 43.0L177.4 48.3L181.4 52.2L186.3 56.1L190.0 58.3L195.4 60.9L201.6 62.8L211.6 63.8L240.7 64.0L244.8 64.3L246.2 64.0L247.1 63.4L260.0 51.3L263.6 48.4L266.9 46.2L270.0 44.7L273.1 43.7L281.7 42.5L290.8 42.1L319.8 41.8L321.6 42.7L329.5 50.9L335.6 56.1L340.2 58.8L347.8 62.1L352.5 63.1L358.9 63.7L390.3 64.0L394.3 64.3L395.5 64.0L396.9 63.1L406.8 53.7L412.9 48.5L417.8 45.5L422.2 43.8L425.5 43.1L437.6 42.2L468.6 41.8L470.1 42.1L472.0 43.6" class="trace-clk"/>
<path d="M88 99H472" class="grid"/><text x="80" y="92.0" text-anchor="end">WWL</text><path d="M88.0 99.0L163.8 99.1L187.1 99.5L190.5 98.6L195.4 96.0L212.8 83.9L218.3 81.1L222.5 79.6L228.0 78.4L233.6 77.7L260.5 76.9L282.9 77.3L308.9 76.8L337.2 77.1L422.2 76.7L425.2 77.7L431.0 81.9L434.8 83.8L439.2 84.9L449.7 86.5L455.4 87.8L462.1 90.2L472.0 94.7" class="trace-w"/>
<path d="M88 134H472" class="grid"/><text x="80" y="127.0" text-anchor="end">WBLn</text><path d="M88.0 112.0L285.3 112.2L302.0 113.0L307.7 113.6L329.5 120.5L337.2 122.1L345.1 123.4L355.7 124.4L369.6 125.2L408.8 126.1L412.1 126.6L422.2 129.3L427.5 130.1L433.6 130.0L451.3 127.8L465.6 126.9L468.9 126.3L472.0 125.2" class="trace-w"/>
<path d="M88 169H472" class="grid"/><text x="80" y="162.0" text-anchor="end">stored bit</text><path d="M88.0 169.0L197.4 168.9L203.9 168.4L222.5 165.3L235.4 164.4L260.8 164.1L337.2 164.1L392.3 163.0L400.7 162.1L403.0 161.5L405.9 160.3L407.7 158.9L409.6 156.9L415.2 148.6L416.4 147.7L417.6 147.3L421.3 147.1L472.0 147.0" class="trace-q"/>
<text x="108.8" y="190" class="muted" text-anchor="middle">0</text>
<text x="212.5" y="190" class="muted" text-anchor="middle">50</text>
<text x="316.3" y="190" class="muted" text-anchor="middle">100</text>
<text x="420.1" y="190" class="muted" text-anchor="middle">150</text>
<text x="280.0" y="205" class="muted" text-anchor="middle">ps</text></svg>
<ol>
<li><strong>Clock high.</strong> The first write is to the other word on this row, so this cell’s bit lines stay high.</li>
<li><strong>Clock low.</strong> The write word line rises. This cell is also connected to its bit lines, but it keeps its 0 since they are both high.</li>
<li><strong>Clock high.</strong> The second write is to this cell. Since the word line is still on, the write column decoder has to pull WBLn low against the cell.</li>
<li><strong>Clock low.</strong> WBLn falls and the cell flips. This is the case that failed with a single write column decoder.</li>
</ol>
</div>
<div class="case" hidden>
<svg class="fig timing" viewBox="0 0 480 401" role="img" aria-label="Simulated waveforms. A 1 is written to one row while a 1 is read from another. The steps are listed below.">
<text x="225.9" y="12" class="strong" text-anchor="middle">write a 1 to row 1</text>
<text x="279.1" y="28" class="strong" text-anchor="middle">read a 1 from row 0</text>
<g class="stage-band" data-blocks="full_write_col_decoder_power row_decoder_read"><rect x="118.0" y="34" width="106.2" height="333"/><text x="171.1" y="48" text-anchor="middle">1</text></g>
<g class="stage-band" data-blocks="row_decoder_write access full_read_col_decoder"><rect x="224.2" y="34" width="109.5" height="333"/><text x="279.0" y="48" text-anchor="middle">2</text></g>
<g class="stage-band" data-blocks="dflipflop"><rect x="333.7" y="34" width="106.5" height="333"/><text x="387.0" y="48" text-anchor="middle">3</text></g>
<path d="M88 80H472" class="grid"/><text x="80" y="73.0" text-anchor="end">clock</text><path d="M88.0 80.0L98.7 80.3L101.1 79.8L119.5 68.0L124.8 64.9L132.2 61.7L139.4 59.7L145.1 59.0L162.6 58.2L206.5 57.8L208.2 58.1L209.7 58.7L219.2 65.7L224.5 69.1L229.0 71.6L236.2 74.6L247.1 77.9L254.3 79.1L263.5 79.7L308.4 80.0L314.7 80.3L316.4 80.1L318.5 79.1L332.7 69.7L341.6 64.5L348.2 61.6L354.2 59.9L360.5 59.1L376.9 58.2L423.0 57.8L425.7 58.7L437.8 67.4L442.7 70.4L447.1 72.6L460.4 77.2L466.5 78.5L472.0 79.3" class="trace-clk"/>
<path d="M88 115H472" class="grid"/><text x="80" y="108.0" text-anchor="end">WWL1</text><path d="M88.0 115.0L194.7 115.0L231.3 115.7L236.2 114.7L243.3 112.1L263.5 102.3L270.0 99.6L278.1 96.8L284.9 95.3L295.2 94.0L305.5 93.5L353.2 92.8L357.0 93.1L360.0 93.7L369.6 97.9L374.8 99.5L381.3 100.7L396.9 102.5L403.5 103.7L413.5 106.3L429.6 111.4L435.5 112.8L448.1 114.1L472.0 114.8" class="trace-w"/>
<path d="M88 150H472" class="grid"/><text x="80" y="143.0" text-anchor="end">WBLn</text><path d="M88.0 128.0L152.2 128.1L192.4 128.9L205.0 130.5L246.2 138.5L270.0 141.9L286.5 142.7L336.0 142.4L340.9 142.9L357.0 145.7L366.2 146.2L373.9 145.9L400.0 143.8L418.0 143.0L422.6 142.4L431.4 140.0L448.1 133.1L455.5 130.5L462.3 129.1L472.0 128.3" class="trace-w"/>
<path d="M88 185H472" class="grid"/><text x="80" y="178.0" text-anchor="end">written bit</text><path d="M88.0 185.0L230.1 185.0L251.7 184.7L283.2 181.2L317.7 179.1L327.3 177.9L331.3 176.7L334.9 174.9L339.2 171.1L344.9 164.9L347.1 163.7L349.5 163.2L472.0 163.0" class="trace-q"/>
<path d="M88 220H472" class="grid"/><text x="80" y="213.0" text-anchor="end">RWL0</text><path d="M88.0 220.0L133.4 220.1L140.5 219.7L145.1 218.9L147.7 217.8L150.7 215.3L162.6 201.0L165.1 199.3L167.8 198.5L176.3 198.0L232.3 198.0L243.3 198.3L265.0 201.7L283.2 202.4L346.0 202.6L350.0 202.1L357.6 199.6L362.1 199.4L366.2 200.1L372.7 201.7L387.1 206.3L398.4 208.6L413.5 210.3L436.5 211.2L442.7 211.9L448.1 213.5L457.4 217.8L461.3 219.2L465.5 219.9L472.0 220.1" class="trace-r"/>
<path d="M88 255H472" class="grid"/><text x="80" y="248.0" text-anchor="end">read bit</text><path d="M88.0 233.0L472.0 233.0" class="trace-q"/>
<path d="M88 290H472" class="grid"/><text x="80" y="283.0" text-anchor="end">RBLn</text><path d="M88.0 268.1L132.2 268.3L149.3 267.7L169.2 269.5L221.5 269.5L234.1 270.0L238.3 270.8L241.2 272.3L253.4 282.1L257.1 284.4L261.0 286.2L265.0 287.5L270.0 288.5L281.5 289.4L343.7 290.0L348.9 289.5L354.2 287.7L360.0 284.6L365.9 280.0L374.8 271.4L376.9 270.3L379.3 269.9L389.0 270.4L433.8 269.8L446.2 270.0L451.7 270.4L454.6 271.2L457.4 272.8L466.5 280.4L472.0 284.3" class="trace-r"/>
<path d="M88 325H472" class="grid"/><text x="80" y="318.0" text-anchor="end">RBL</text><path d="M88.0 325.0L242.3 325.0L250.1 324.7L257.1 323.8L265.0 322.2L309.8 310.8L328.7 306.5L342.7 304.4L360.5 303.4L368.6 303.3L374.8 303.8L457.4 314.6L464.8 315.0L472.0 314.2" class="trace-r"/>
<path d="M88 360H472" class="grid"/><text x="80" y="353.0" text-anchor="end">DR</text><path d="M88.0 360.0L355.1 360.0L365.0 360.4L369.6 359.3L373.9 356.8L378.3 352.5L388.4 341.1L390.3 339.6L393.1 338.5L396.9 338.2L410.0 338.0L463.3 337.9L472.0 338.1" class="trace-r"/>
<text x="118.0" y="381" class="muted" text-anchor="middle">0</text>
<text x="193.0" y="381" class="muted" text-anchor="middle">25</text>
<text x="268.0" y="381" class="muted" text-anchor="middle">50</text>
<text x="343.0" y="381" class="muted" text-anchor="middle">75</text>
<text x="418.0" y="381" class="muted" text-anchor="middle">100</text>
<text x="280.0" y="396" class="muted" text-anchor="middle">ps</text></svg>
<ol>
<li><strong>Clock high.</strong> The write column decoder starts pulling WBLn low while the read word line for row 0 rises.</li>
<li><strong>Clock low.</strong> The cell on row 1 is written while the cell on row 0 pulls RBLn low. They share a column but not a bit line, so neither affects the other.</li>
<li><strong>Clock high.</strong> The flip-flop outputs the 1 from row 0.</li>
</ol>
</div>
<div class="case" hidden>
<svg class="fig timing" viewBox="0 0 480 366" role="img" aria-label="Simulated waveforms. A 0 is written over a 1 while the same cell is read, and then it is read again. The steps are listed below.">
<text x="176.2" y="12" class="strong" text-anchor="middle">write a 0</text>
<text x="176.2" y="28" class="strong" text-anchor="middle">read</text>
<text x="348.4" y="28" class="strong" text-anchor="middle">read again</text>
<g class="stage-band" data-blocks="full_write_col_decoder_power row_decoder_read"><rect x="107.2" y="34" width="68.0" height="298"/><text x="141.2" y="48" text-anchor="middle">1</text></g>
<g class="stage-band" data-blocks="row_decoder_write access full_read_col_decoder"><rect x="175.2" y="34" width="70.1" height="298"/><text x="210.2" y="48" text-anchor="middle">2</text></g>
<g class="stage-band" data-blocks="dflipflop row_decoder_read"><rect x="245.2" y="34" width="68.2" height="298"/><text x="279.3" y="48" text-anchor="middle">3</text></g>
<g class="stage-band" data-blocks="access full_read_col_decoder"><rect x="313.4" y="34" width="70.3" height="298"/><text x="348.5" y="48" text-anchor="middle">4</text></g>
<g class="stage-band" data-blocks="dflipflop"><rect x="383.7" y="34" width="68.0" height="298"/><text x="417.7" y="48" text-anchor="middle">5</text></g>
<path d="M88 80H472" class="grid"/><text x="80" y="73.0" text-anchor="end">clock</text><path d="M88.0 80.0L94.9 80.3L96.4 79.8L108.2 68.0L111.6 64.9L116.5 61.5L121.0 59.7L126.2 58.8L135.8 58.2L163.8 57.8L164.9 58.1L165.9 58.7L170.7 64.3L174.4 68.2L177.7 71.1L181.5 73.8L186.7 76.6L189.8 77.9L194.5 79.1L199.5 79.7L233.7 80.2L235.5 79.1L244.7 69.6L249.8 64.9L254.1 61.8L257.8 60.1L262.1 59.1L271.6 58.3L301.8 57.8L302.8 57.9L304.1 58.7L310.9 66.4L316.7 71.7L321.3 74.6L326.0 77.1L328.5 78.0L333.1 79.1L338.8 79.7L367.6 80.0L371.3 80.3L372.6 80.0L373.8 79.1L382.7 69.9L388.5 64.6L392.8 61.6L396.8 59.9L400.4 59.1L410.1 58.2L440.7 57.8L442.3 58.7L450.6 68.0L454.1 71.2L456.7 73.1L464.6 77.3L468.3 78.6L472.0 79.3" class="trace-clk"/>
<path d="M88 115H472" class="grid"/><text x="80" y="108.0" text-anchor="end">WWL</text><path d="M88.0 115.0L157.2 115.0L179.7 115.6L182.8 114.7L187.3 112.1L200.4 102.2L204.5 99.5L208.6 97.3L213.0 95.6L218.8 94.3L225.2 93.6L257.8 92.7L259.7 92.9L261.4 93.6L267.1 98.1L271.0 100.1L275.0 101.3L284.0 102.6L289.0 103.9L295.9 106.5L308.1 112.3L311.6 113.3L316.1 114.0L324.7 114.5L348.8 114.9L472.0 115.0" class="trace-w"/>
<path d="M88 150H472" class="grid"/><text x="80" y="143.0" text-anchor="end">WBL</text><path d="M88.0 128.0L126.4 128.1L153.1 128.9L161.9 130.5L189.2 138.7L204.5 142.0L215.1 142.8L248.8 142.5L262.4 145.8L270.0 147.2L280.9 148.3L294.4 148.9L300.7 148.5L305.7 146.9L310.9 144.0L323.5 135.3L329.4 131.6L334.0 129.6L339.6 128.5L355.1 128.0L472.0 128.0" class="trace-w"/>
<path d="M88 185H472" class="grid"/><text x="80" y="178.0" text-anchor="end">stored bit</text><path d="M88.0 163.0L204.5 163.1L232.7 167.5L239.9 169.1L243.0 170.3L245.5 172.0L247.6 174.0L251.8 179.3L254.9 181.6L263.8 183.1L273.1 183.9L305.7 185.0L472.0 185.0" class="trace-q"/>
<path d="M88 220H472" class="grid"/><text x="80" y="213.0" text-anchor="end">RWL</text><path d="M88.0 220.0L117.0 220.1L121.4 219.7L124.2 219.0L126.0 218.0L127.9 215.7L130.1 211.8L134.8 202.7L136.3 200.3L138.1 198.8L140.4 198.2L184.1 198.0L188.5 198.6L198.7 201.2L205.6 202.1L252.9 202.7L254.9 202.4L256.6 201.8L261.0 198.6L262.4 197.9L266.6 197.2L278.0 198.0L323.5 198.0L327.9 198.5L338.8 200.5L351.2 201.1L390.7 201.4L392.4 201.1L395.6 199.6L397.1 199.4L398.9 200.2L400.7 202.5L402.6 206.6L405.2 214.1L406.0 216.0L407.0 217.3L408.3 218.0L411.5 218.3L449.6 218.2L455.3 218.6L464.6 219.9L472.0 220.0" class="trace-r"/>
<path d="M88 255H472" class="grid"/><text x="80" y="248.0" text-anchor="end">RBLn</text><path d="M88.0 233.1L116.1 233.3L127.0 232.7L133.7 234.0L139.5 234.6L173.5 234.8L181.2 235.1L184.1 235.9L186.0 237.4L192.5 245.6L196.3 249.5L199.5 251.7L203.4 253.2L208.6 254.2L214.1 254.6L252.4 255.2L255.7 254.5L257.1 253.6L259.0 251.8L261.0 249.2L263.1 245.7L268.2 235.2L269.6 233.7L271.6 233.2L324.0 233.1L391.1 234.2L397.6 233.1L413.8 232.9L472.0 233.0" class="trace-r"/>
<path d="M88 290H472" class="grid"/><text x="80" y="283.0" text-anchor="end">RBL</text><path d="M88.0 290.0L186.7 290.0L191.5 289.7L196.3 288.8L201.3 287.2L229.9 275.8L242.1 271.4L251.3 269.3L263.5 268.3L268.9 268.9L297.4 275.8L329.8 282.7L345.5 285.5L359.5 287.3L374.6 288.5L392.4 289.3L472.0 290.0" class="trace-r"/>
<path d="M88 325H472" class="grid"/><text x="80" y="318.0" text-anchor="end">DR</text><path d="M88.0 325.0L259.0 325.0L265.3 325.4L267.7 324.6L270.3 322.5L273.1 318.6L280.4 305.8L282.1 304.1L284.4 303.2L327.9 302.9L334.0 303.1L401.4 303.0L409.4 302.6L410.5 302.9L411.8 303.9L421.1 313.1L426.1 317.6L429.9 320.2L434.6 322.3L440.0 323.6L447.2 324.5L460.9 324.9L472.0 324.7" class="trace-r"/>
<text x="107.2" y="346" class="muted" text-anchor="middle">0</text>
<text x="203.2" y="346" class="muted" text-anchor="middle">50</text>
<text x="299.2" y="346" class="muted" text-anchor="middle">100</text>
<text x="395.2" y="346" class="muted" text-anchor="middle">150</text>
<text x="280.0" y="361" class="muted" text-anchor="middle">ps</text></svg>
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

| Delay | Measured from | Time |
|---|---|---|
| Write word line rises | falling edge | 11–12 ps |
| Cell flips | falling edge | 37–38 ps |
| Read word line rises | rising edge | 13–14 ps |
| Read bit line falls | falling edge | 8 ps |
| Inverted read bit line rises | falling edge | 24 ps |
| Output changes | rising edge | 16–20 ps |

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

<script src="/js/sram.js" defer></script>
