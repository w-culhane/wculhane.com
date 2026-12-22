+++
description = "Resume of William Culhane, computer engineer: education, work experience, and projects."
+++

<div class="heading-line">
<h1 id="resume">Resume</h1>
<a href="/doc/resume.pdf" aria-label="Resume PDF">PDF</a>
</div>

[will@wculhane.com](mailto:will@wculhane.com) &middot;
[GitHub](https://github.com/w-culhane) &middot;
[LinkedIn](https://www.linkedin.com/in/william-culhane)

<div class="heading-line">
<h2 id="education">Education</h2>
<a href="/courses/">courses</a>
</div>

<h3 id="nc-state">North Carolina State University <span class="date">December 2026</span></h3>

<p class="role">M.S. Computer Engineering <span>GPA: 3.90</span></p>

- Relevant coursework: Advanced Microarchitecture, VLSI Systems Design, Electronic System
  Level & Physical Design, Advanced Functional Verification with UVM

<h3 id="montana-state">Montana State University <span class="date">May 2024</span></h3>

<p class="role">B.S. Chemical Engineering &amp; B.S. Computer Engineering <span>GPA: 3.86</span></p>

- Dean's List, Tau Beta Pi, National Merit Scholar

## Work Experience

<h3 id="arm">Arm <span class="date range">May&nbsp;2026&nbsp;– August&nbsp;2026</span></h3>

<p class="role">Post-Silicon Validation Engineering Intern <span>Austin, TX</span></p>

- Developed a Python application for configuring and analyzing trace data from the
  Coherent Mesh Network (CMN) used in Arm SoCs
- Designed a register-accurate GUI for configuring debug trace components (DTMs and
  DTCs), streamlining trace setup
- Implemented heuristic reconstruction of captured CMN flits into higher-level
  transactions, enriching trace data for downstream analysis
- Integrated an LLM debug agent to interpret trace results and assist validation
  engineers in troubleshooting post-silicon validation issues

<h3 id="teaching-assistant">Montana State University <span class="date range">August&nbsp;2022&nbsp;– May&nbsp;2024</span></h3>

<p class="role">Teaching Assistant for SoC FPGAs: Hardware/Software Codesign <span>Bozeman, MT</span></p>

- Guided students through FPGA development using Intel Quartus and MATLAB Simulink,
  assisting with RTL design, hardware debugging, synthesis issues, and Linux device
  driver development
- Assessed student projects and provided detailed feedback on digital logic
  implementation, verification, and system integration

<h3 id="texas-instruments">Texas Instruments <span class="date range">May&nbsp;2023&nbsp;– August&nbsp;2023</span></h3>

<p class="role">Quality Engineering Intern (Failure Analysis) <span>Tucson, AZ</span></p>

- Characterized and optimized ion mill process parameters for cross-sectioning analog
  devices, systematically evaluating parameter combinations to improve milling efficiency
  and surface quality for failure analysis
- Performed semiconductor device decapsulation and electrical isolation to localize
  defects and conduct root-cause failure analysis, using laser ablation, chemical
  etching, and physical inspection techniques to support investigations

## Projects

<h3 id="lc-3"><a href="/projects/#lc-3-processor-verification">UVM Verification of a Pipelined LC-3 Processor</a> <span class="date range">September&nbsp;2026&nbsp;– November&nbsp;2026</span></h3>

- Built a UVM Framework environment on a team of five, with a scoreboard and reference
  model for each of the six stages, covering all 12 implemented opcodes and 37,448
  operand encodings
- Set up the environment structure and the coverage and test plan flow, and sped up the
  regression by splitting the operand sweep into parallel jobs

<h3 id="cnn"><a href="/projects/cnn-accelerator/">Convolutional Neural Network Accelerator</a> <span class="date range">Fall&nbsp;2025, Fall&nbsp;2026</span></h3>

- Designed a pipelined DRAM-interfaced CNN accelerator in SystemVerilog to execute 4×4
  convolution, leaky ReLU, and pooling on input images for edge detection
- Achieved performance ranking within the top 15% of the class through pipeline
  optimization
- Redesigned the accelerator in SystemC with Catapult HLS as part of a RISC-V SoC, running
  263.6× faster than software on the same system

<h3 id="sram"><a href="/projects/sram/">Full-Custom 32-Bit SRAM Array</a> <span class="date range">April&nbsp;2026&nbsp;– May&nbsp;2026</span></h3>

- Designed the bit cell, matrix, and flip-flops of a 1R/1W SRAM on a team of three using
  Synopsys Custom Compiler, and performed most of the integration and transistor sizing
- Verified the layout through DRC/LVS, parasitic extraction, and post-layout simulation
