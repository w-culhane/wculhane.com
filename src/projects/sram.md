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

<figure class="sram-map" data-lit="" hidden></figure>

This map is arranged like the layout and is repeated in the sections below to show
where each component fits. Write data comes in from the left through the write column
decoder, and read data leaves on the right through the read column decoder and
flip-flops.

The layout is rotated a quarter turn to fit the page, so the word lines are vertical
and the bit lines are horizontal.

<figure class="viz" id="sram-viewer">
<img src="/img/sram-layout.svg" width="1344" height="570" alt="Layout of the full SRAM, with the bit cell matrix in the center.">
</figure>

## Bit cell

<figure class="sram-map" data-lit="cell" hidden></figure>

We used a standard 8T bit cell since it has separate bit lines for reading and writing.
Reads go through a two-transistor stack that doesn't disturb the stored value, which
makes it more stable than a 6T cell. The write access transistors (M4 and M5) were
doubled to four fins to improve write speed.

<figure class="viz circuit" data-part="cell">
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

## Bit cell matrix

<figure class="sram-map" data-lit="matrix" hidden></figure>

The matrix is eight rows of four cells. Each row shares a read and a write word line,
and each column shares a read bit line and a pair of write bit lines. Since a word is
only two bits, each row holds two words.

<figure class="viz circuit" data-part="matrix" hidden></figure>

## Row decoders

<figure class="sram-map" data-lit="row_decoder_write row_decoder_read" hidden></figure>

Both row decoders use a NOR decoder style, where a series of NMOS transistors pull each
word line to ground unless it is selected. A clocked PMOS pulls up the line that is
left. The write decoder also has a pass transistor on each line that is controlled by
write enable, along with an NMOS that holds the line low when writes are disabled.
Write word lines rise when the clock goes low, and read word lines rise when it goes
high.

<figure class="viz circuit" data-part="row_decoder_write" hidden></figure>

## Write column decoder

<figure class="sram-map" data-lit="full_write_col_decoder_power" hidden></figure>

The write column decoder connects the write data to the correct bit lines based on the
lowest write address bit. The bit lines that aren't selected are pulled to
V<sub>DD</sub>.

<figure class="viz circuit" data-part="full_write_col_decoder_power" hidden></figure>

## Read column decoder

<figure class="sram-map" data-lit="full_read_col_decoder" hidden></figure>

The read bit lines are precharged while the clock is high. The bit cell reads out the
inverse of the stored value, so each bit line goes through an inverter before a pass
transistor mux connects the selected pair to the output flip-flops. There are no sense
amplifiers.

<figure class="viz circuit" data-part="full_read_col_decoder" hidden></figure>

## Output flip-flops

<figure class="sram-map" data-lit="dflipflop" hidden></figure>

Each output bit has a flip-flop, which is made of two latches that are open on opposite
clock levels. This means the output only changes on the rising edge.

<figure class="viz circuit" data-part="dflipflop" hidden></figure>

### Latch

Each latch is made of four NAND gates. While E is 1, the two on the left pull either Sn
or Rn low depending on D, which sets or resets the pair on the right. While E is 0, Sn
and Rn are both 1, so the pair holds its value.

<figure class="viz circuit" data-part="latch" hidden></figure>

### Inverter

The latch enables come from the clock through two inverters, so one latch closes as the
other opens. The inverters in the column decoders use the same transistor sizes.

<figure class="viz circuit" data-part="inverter" hidden></figure>

## Next steps

Next I would like to find a more area-efficient solution for the write column decoder.
Back-to-back writes to the same row were failing since the decoder was too weak to flip
a cell while the word line was still on, and we got around this by putting a second copy
in parallel. This works, but it makes the whole layout about 10% longer. Changing the
sizing ratio of the internal pull-up PMOS versus the bit line drivers should allow a
single decoder to work.

Sense amplifiers could also be added to improve read speed.

<script src="/js/sram.js" defer></script>
