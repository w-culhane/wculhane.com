// Runs the RTL accelerator on mem.hex and writes every output pixel to out.txt. trace.txt
// has the registers behind the figures, for the cycles around output row 82, column 292.
`timescale 1ns/1ps
module tb;
  logic clk = 0, reset_n = 0, start = 0, ready;
  always #5 clk = ~clk;

  logic [1:0] icmd, ocmd;
  logic [31:0] iaddr, oaddr, rdata, wdata;
  logic [7:0] idin, idout, odin;
  logic [9:0] raddr, waddr;
  logic ioe, ooe, re, we;

  dut u (.clk, .reset_n, .start, .ready,
    .input_CMD(icmd), .input_addr(iaddr), .input_dout(idout), .input_din(idin), .input_oe(ioe),
    .output_CMD(ocmd), .output_addr(oaddr), .output_dout(8'd0), .output_din(odin), .output_oe(ooe),
    .read_address(raddr), .read_data(rdata), .read_enable(re),
    .write_address(waddr), .write_data(wdata), .write_enable(we));
  sram1r1w sram (.clk, .read_address(raddr), .read_data(rdata), .read_enable(re),
    .write_address(waddr), .write_data(wdata), .write_enable(we));

  // DRAM: each command transfers eight bytes, starting with the highest address. The first
  // byte arrives six cycles after a read, and is sent five cycles after a write.
  logic [7:0] imem [0:1048591], omem [0:262143];
  logic [31:0] raddrs [0:12], waddrs [0:12];
  logic reads [0:12], writes [0:12];
  always @(posedge clk) begin
    raddrs[0] <= iaddr; reads[0] <= icmd == 2'b01;
    waddrs[0] <= oaddr; writes[0] <= ocmd == 2'b10;
    for (int i = 12; i > 0; i--) begin
      raddrs[i] <= raddrs[i-1]; reads[i] <= reads[i-1];
      waddrs[i] <= waddrs[i-1]; writes[i] <= writes[i-1];
    end
    for (int i = 0; i < 8; i++) if (writes[4+i]) omem[waddrs[4+i][17:0] + 7 - i] <= odin;
  end
  always_comb begin
    idout = 0;
    for (int i = 0; i < 8; i++) if (reads[5+i]) idout = imem[raddrs[5+i] + 7 - i];
  end

  int cycle = 0, started = 0, trace, out;
  initial begin
    $readmemh("mem.hex", imem);
    for (int i = 0; i < 13; i++) begin reads[i] = 0; writes[i] = 0; end
    for (int i = 0; i < 262144; i++) omem[i] = 0;
    trace = $fopen("trace.txt", "w");
    repeat (4) @(posedge clk);
    #1 reset_n = 1;
  end

  `define B u.buffer_manager_u
  `define C u.gen_convolver[0].convolver_u
  `define W u.dram_o_driver_u
  `define ONE(name, value) $fwrite(trace, "%s=%0d ", name, value);
  `define LIST(name, n, value) begin $fwrite(trace, "%s=", name); for (int i = 0; i < n; i++) $fwrite(trace, "%0d,", value); $fwrite(trace, " "); end
  always @(negedge clk) if (reset_n) begin
    cycle++;
    start <= ready && started == 0;
    if (ready && started == 0) started = cycle;
    if (`B.conv_row == 82 && `B.conv_count >= 136 && `B.conv_count <= 156) begin
      `ONE("read_align", u.dram_i_driver_u.alignment_count)
      `ONE("dram_valid", `B.dram_valid_r) `ONE("sram_valid", `B.sram_read_valid_r) `ONE("sram_write", `B.sram_write_enable)
      `ONE("column", `B.load_offset_x) `ONE("row", `B.load_offset_y) `ONE("group", `B.load_count)
      `ONE("shift", `B.shift_workbuf) `ONE("copy", `B.load_done)
      `ONE("convolve", `B.run_convolver) `ONE("conv_row", `B.conv_offset_y)
      `LIST("loading", 40, `B.load_buffer[i/8][i%8]) `LIST("waiting", 40, `B.intermediate_buffer[i/8][i%8]) `LIST("working", 40, `B.working_buffer[i/8][i%8])
      `LIST("pixels", 4, `C.in_data_r[i]) `LIST("multiplicands", 4, `C.multiplicands[i][0]) `LIST("weights", 4, `C.multiplicands[i][1])
      `LIST("products", 4, `C.products[i]) `ONE("total", `C.conv_acc) `LIST("results", 4, u.conv_result[i])
      `ONE("pool_done", u.pool_done[0])
      `ONE("write_state", `W.state) `ONE("write_align", `W.alignment_count) `ONE("write_address", `W.address_count) `ONE("write_size", `W.buffer_size)
      $fwrite(trace, "\n");
    end
    if (started > 0 && cycle > started + 1000 && ready) begin
      repeat (100) @(posedge clk);  // for the last writes
      out = $fopen("out.txt", "w");
      for (int i = 0; i < 262144; i++) $fwrite(out, "%0d\n", $signed(omem[i]));
      $fclose(out); $fclose(trace); $finish;
    end
  end
endmodule
