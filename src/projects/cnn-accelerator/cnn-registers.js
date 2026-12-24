// The names of registers that other scripts look for, as signal() in extract_gates.py has them. The ones
// in the RTL version are from the source. Catapult made the names in the HLS version, and synthesis merged
// some registers, so those can have the name of something else.

export const upTo = (n) => Array.from({ length: n }, (_, i) => i);
const from = (first, last) => upTo(last - first + 1).map((i) => first + i);
const each = (register, bits) => bits.map((bit) => `${register}[${bit}]`);
const escaped = (signal) => signal.replace(/[[\].]/g, "\\$&");
export const anyOf = (signals) => new RegExp(`^(${signals.map(escaped).join("|")})$`);
export const bitsOf = (name) => new RegExp(`^${escaped(name)}(\\[\\d\\])?$`); // or the register, if it has one bit
const manager = (name, bits) => each(`buffer_manager_u.${name}`, upTo(bits));
const convolver = (i, name) => new RegExp(`^gen_convolver\\[${i}\\]\\.convolver_u\\.${name}`);

export const RTL = {
  sram: {
    state: "buffer_manager_u.sram_writer_state",
    writeData: /^(buffer_manager_u\.sram_write_(data|enable)|sram_driver_u\.(write_data_r|sr_write_data|sr_write_enable|write_enable_r)(\[|$))/,
    readData: /^(sram_driver_u\.read_data|buffer_manager_u\.sram_read_data_r)\[/,
    addressPins: /^sram_driver_u\.sr_(read|write)_address\[/,
    readValid: /^(buffer_manager_u\.sram_read_(valid_r|enable)|sram_driver_u\.read_(valid|ready|enable_r|enable_r_r))$/,
    readAddress: each("sram_driver_u.pointer_read", upTo(10)),
    writeAddress: each("sram_driver_u.pointer_write", upTo(10)),
  },
  rowControl: {
    state: "buffer_manager_u.state",
    handshakes: /^buffer_manager_u\.(start_r|ready|dram_start|dram_ready_r|dram_valid_r)$/,
    bufferFull: /^buffer_manager_u\.load_done$/,
    convolverSignals: /^buffer_manager_u\.conv_(valid|y)(\[|$)/,
    loadColumn: manager("load_offset_x", 3),
    loadRow: manager("load_offset_y", 3),
    loadCount: manager("load_count", 7),
    loadPass: manager("load_row", 9),
    kernelRow: manager("conv_offset_y", 2),
    stepCount: manager("conv_count", 8),
    pass: manager("conv_row", 9),
    waitTimer: manager("wait_timer", 6),
  },
  dramReader: {
    state: "dram_i_driver_u.state",
    address: /^dram_i_driver_u\.addr\[/,
    command: /^dram_i_driver_u\.(CMD|command_select)(\[|$)/,
    handshake: /^dram_i_driver_u\.(start_r|ready)$/,
    pixelRead: /^dram_i_driver_u\.(data|valid|dout_r)(\[|$)/,
    cycle: each("dram_i_driver_u.alignment_count", upTo(6)),
    column: each("dram_i_driver_u.address_count", from(3, 11)),
    row: each("dram_i_driver_u.row_offset", from(10, 19)),
  },
  dramWriter: {
    state: "dram_o_driver_u.state",
    command: /^dram_o_driver_u\.(CMD|command_select)(\[|$)/,
    endOfRow: /^dram_o_driver_u\.row_padding_flag$/,
    pixelSent: /^dram_o_driver_u\.din/,
    cycle: each("dram_o_driver_u.alignment_count", upTo(4)),
    address: each("dram_o_driver_u.address_count", from(3, 17)),
    pixel: each("dram_o_driver_u.output_index", upTo(3)),
    writePosition: each("dram_o_driver_u.pointer_write", from(1, 3)),
    readPosition: each("dram_o_driver_u.pointer_read", [3]),
    pairs: each("dram_o_driver_u.row_block_count", upTo(8)),
  },
  convolver: {
    state: (i) => `gen_convolver[${i}].convolver_u.state`,
    delays: convolver(0, "(in_valid_r|data_offset_y_r)"), // synthesis merged these for all eight
    done: (i) => convolver(i, "conv_done$"),
    rowsAdded: (i) => each(`gen_convolver[${i}].convolver_u.acc_count`, upTo(2)),
    product: /products\[(\d)\]\[(\d+)\]$/,
    total: (bit) => `.conv_acc[${bit}]`,
    totalBit: /\.conv_acc\[(\d+)\]$/,
  },
  pool: {
    result: (i, n) => new RegExp(`^pool_u${i}\\.in_data_r\\[${n}\\]`),
    valid: (i) => new RegExp(`^pool_u${i}\\.(in_valid_r|pool_done)`),
    pixel: (i) => new RegExp(`^pool_u${i}\\.pool_result`),
    pixelBit: /pool_result\[(\d+)\]$/,
  },
};

export const HLS = {
  // Of the states, which have one each except for st_fl. The one for st_cnt is inverted, and st_drain has
  // the same one as the valid signal of the results.
  states: { st_cnt: "st_cnt_sva", st_img: "st_img_sva", st_ker: "st_ker_sva", st_band: "st_band_sva", st_comp: "st_comp_sva", st_drain: "z_out_cnsi_ivld" },
  ports: {
    cpu: "ctrl_in_cnsi_irdy",
    image: "x_in_cnsi_irdy",
    kernels: "w_in_cnsi_irdy",
    results: "z_out_cnsi_ivld",
    all: /_cnsi_(irdy|ivld)$/,
    ramAccess: /^(reg_img_rsci_cgo_ir_cse|while_asn_994_itm_2|while_else_3_asn_itm_2|while_else_3_else_asn_8_itm_2|while_else_3_else_lor_lpi_1_dfm_st_2|while_else_3_if_if_slc_image_word_1_0_itm_1)/,
    bandLoads: /^(while_and_162_itm_1|while_else_3_else_and_148_psp|while_else_3_else_and_159_tmp_1|while_else_3_else_lor_lpi_1_dfm_1$)/,
  },
  // [the bits of each counter, whether it is at its last value]
  counters: {
    imageWord: [each("image_word_sva", upTo(7)), "iw_last_sva"],
    kernelWord: [each("kernel_word_sva", upTo(4)), "kw_last_sva"],
    bandStep: [each("band_step_sva", upTo(3)), "bs_last_sva"],
    column: [each("compute_step_sva", upTo(5)), "cs_end_sva"],
    cycle: [each("fl_step_sva", upTo(4)), "fl_last_sva_dfm_6_1"],
    resultWord: [each("drain_word_sva", upTo(5)), "dw_last_sva"],
    row: [each("pi_sva", upTo(4)), "pi_last_sva"],
    kernel: [each("k_sva", upTo(3)), "while_else_3_else_else_1_mux_19_itm_1"],
    imagesLeft: [[...each("nleft_sva_3_0", upTo(4)), ...each("nleft_sva_7_4", upTo(4))], "nleft_one_sva"],
    readRow: [["ra_0_sva", ...each("ra_4_1_sva", upTo(4))]],
    nextBand: [each("rb_4_1_sva", upTo(4))],
  },
  // The registers that move along the pipeline with each result, and the stage of each
  tags: {
    valid: { while_and_231_itm_1: 2, while_and_331_itm_2: 3, vp_sva: 4, pair_valid_sva: 5, v2_sva: 6, vr_sva: 7, v3_sva: 8, vpair_sva: 9, split_valid_sva: 10, v4_sva: 11, vavg_sva: 12, valid8_sva_1: 13, valid8_sva: 14 },
    column: { pj1_sva: 1, pj1p_sva: 2, pj1q_sva: 3, pjp_sva: 4, pair_col_sva: 5, pj2_sva: 6, pjr_sva: 7, pj3_sva: 8, pjpair_sva: 9, split_col_sva: 10, pj4_sva: 11, pjavg_sva: 12, col8_sva_1: 13, col8_sva: 14 },
    pastBottom: { zr1p_sva: 2, zr1q_sva: 3, zrp_sva: 4, pair_last_row_sva: 5, zr2_sva: 6, zr2_lpi_2_svs: 7 },
    pastRight: { zc1_sva: 1, zc1p_sva: 2, zc1q_sva: 3, zcp_sva: 4, pair_last_col_sva: 5, zc2_sva: 6, while_for_1_lor_sva_1: 7 },
  },
  relu: {
    results: ["while_for_a_qr_1", "while_for_qr_2", "while_for_qr_3", "while_for_qr_lpi"].map((name) => new RegExp(`^${name}_`)),
    total: /^acc2_\d_sva_1\[(\d+)\]$/,
    valid: "while_stage_0_2",
    // Whether the result of each convolver is past the edge of the image, which the first never is
    edges: [undefined, "relu_zero_1_sva", "relu_zero_2_sva", "while_for_1_lor_lpi_1"],
  },
  average: {
    // The lowest two bits of the sum, which only load for negative sums
    lowest: ["operator_22_true_1_asn_itm", "pool4_slc_pool4_10_1_0_itm"],
    first: "pool4_0_sva", // bit 0, which comes right from the carry-save adders
    held: /^pool4_slc_pool4_10_1_9_1_1_itm\[(\d+)\]$/, // from bit 2
    upper: /^while_ac_int_cctor_4_lpi_1\[(\d+)\]$/, // from bit 11, before the carry
    top: /^pool4_21_11_sva\[(\d+)\]$/, // from bit 11
  },
  clipping: { pixel: /^pixel8_/, pixelBit: /^pixel8_6_0_sva/, average: /^avg_19_0_sva_8_0\[\d\]$/, valid: /^valid8_sva_1$/ },
};

// Which product register holds each four bits of the kernel, from the lowest. Catapult reused these for the
// copy of the kernel that the multipliers read, since the products themselves don't need registers.
const KERNEL_COPY = [7, 63, 9, 8, 11, 10, 1, 12, 14, 13, 16, 15, 18, 17, 20, 19, 22, 21, 23, 2, 0, 24, 26, 25, 28, 27, 30, 29, 32, 31, 33, 3];
export const kernelCopy = (value, half = "lower") => {
  const low = 16 * KERNEL_COPY[2 * value + (half === "upper" ? 1 : 0)];
  return `prod_1_${low + 3}_${low}_sva[0]`;
};
export function isKernelCopy(name) {
  const [, high, low] = name.match(/^prod_1_(\d+)_(\d+)_sva\[\d+\]$/) ?? [];
  return high - low === 3 && KERNEL_COPY.includes(low / 16);
}
