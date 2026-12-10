// Margolus partition engine on a W x H torus that keeps the lattice in memory and updates it by a
// scan over its row pairs, one scan per step (ADR-004; docs/GLOSSARY.md, "scan"). Data is read in
// a fixed scan order, passed through the rule table and written back where it came from, as in
// Margolus's CAM-8 (arXiv:comp-gas/9509001, section 2.1).
//
// Cell (x, y) is bit x of row y. Even rows sit in one memory and odd rows in another, so a row pair
// is read in one clock: on partition phase 0 the pair (2k, 2k+1), on phase 1 the pair
// (2k+1, 2k+2 mod H). On phase 1 the blocks also start one column to the right, wrapping. Inside a
// block
//     a b
//     c d
// the block code is a + 2b + 4c + 8d, and the table maps it through nibble `code` (bits
// 4*code+3 .. 4*code), exactly as src/core/referenceEngine.ts and margolus_torus.v.
//
// `phase` is the partition the next forward step uses (MargolusEngine.nextPhase). A forward step
// applies `rule` on `phase`; a backward step applies `inv_rule` on the other partition; both toggle
// `phase` when the scan ends. The rule is an input and is read when a step starts.
//
// A step takes H/2 + 2 clocks: `start` is taken when `busy` is low, the scan reads one row pair per
// clock, writes it back one clock later, and drops `busy` with the last write. While `busy` is low
// the row port reads and writes whole rows: `row_rdata` shows row `row_addr` one clock after it is
// presented, and `row_we` writes `row_wdata` there.
module margolus_scan #(
    parameter integer W = 64,
    parameter integer H = 64
) (
    input  wire                 clk,
    input  wire [63:0]          rule,
    input  wire [63:0]          inv_rule,
    input  wire                 start,       // one step, taken when busy is low
    input  wire                 backward,
    output reg                  busy = 1'b0,
    input  wire                 set_phase,   // takes new_phase when busy is low; a start in
                                             // the same clock steps from new_phase
    input  wire                 new_phase,
    output reg                  phase = 1'b0,
    input  wire                 row_we,
    input  wire [$clog2(H)-1:0]  row_addr,
    input  wire [W-1:0]         row_wdata,
    output wire [W-1:0]         row_rdata
);
    localparam integer D = H / 2;
    localparam integer AW = (D > 1) ? $clog2(D) : 1;
    localparam integer YW = $clog2(H);

    reg [W-1:0] even_rows [0:D-1];
    reg [W-1:0] odd_rows  [0:D-1];

    // ---- scan control ---------------------------------------------------------------------------
    reg          reading = 1'b0;       // a row pair is read in this clock
    reg          writing = 1'b0;       // the pair read in the previous clock is written in this one
    reg [AW-1:0] k = 0;                // pair being read
    reg [AW-1:0] k_q = 0;              // pair being written
    reg          p = 1'b0;             // partition of this scan
    reg [63:0]   tbl = 64'd0;          // table of this scan

    function [AW-1:0] next_pair(input [AW-1:0] i);
        next_pair = (i == D - 1) ? {AW{1'b0}} : i + 1'b1;
    endfunction

    // The partition a step starts from: the one set_phase writes in the same clock, if it does.
    wire step_phase = set_phase ? new_phase : phase;

    always @(posedge clk) begin
        if (!busy) begin
            if (set_phase) phase <= new_phase;
            if (start) begin
                busy <= 1'b1;
                p <= backward ? ~step_phase : step_phase;
                tbl <= backward ? inv_rule : rule;
                k <= 0;
                reading <= 1'b1;
            end
        end else begin
            writing <= reading;
            k_q <= k;
            if (reading) begin
                if (k == D - 1) reading <= 1'b0;
                else k <= k + 1'b1;
            end
            if (writing && !reading) begin
                busy <= 1'b0;
                phase <= ~phase;
            end
        end
    end

    // ---- memories: one read and one write port each ---------------------------------------------
    wire [YW-1:0] port_row = row_addr >> 1;
    wire [AW-1:0] port_addr = port_row[AW-1:0];
    wire [AW-1:0] even_ra = reading ? (p ? next_pair(k) : k) : port_addr;
    wire [AW-1:0] odd_ra = reading ? k : port_addr;

    reg [W-1:0] even_q, odd_q;
    reg         odd_sel = 1'b0;
    always @(posedge clk) begin
        even_q <= even_rows[even_ra];
        odd_q <= odd_rows[odd_ra];
        odd_sel <= row_addr[0];
    end
    assign row_rdata = odd_sel ? odd_q : even_q;

    // ---- the row pair through the table ---------------------------------------------------------
    wire [W-1:0] top = p ? odd_q : even_q;
    wire [W-1:0] bot = p ? even_q : odd_q;
    // On phase 1 rotate one column so that every block sits at columns (2j, 2j+1).
    wire [W-1:0] top_a = p ? {top[0], top[W-1:1]} : top;
    wire [W-1:0] bot_a = p ? {bot[0], bot[W-1:1]} : bot;

    wire [W-1:0] top_n, bot_n;
    genvar j;
    generate
        for (j = 0; j < W / 2; j = j + 1) begin : blocks
            wire [3:0] code = {bot_a[2*j+1], bot_a[2*j], top_a[2*j+1], top_a[2*j]};
            wire [3:0] out = tbl[code * 4 +: 4];
            assign top_n[2*j] = out[0];
            assign top_n[2*j+1] = out[1];
            assign bot_n[2*j] = out[2];
            assign bot_n[2*j+1] = out[3];
        end
    endgenerate

    wire [W-1:0] top_w = p ? {top_n[W-2:0], top_n[W-1]} : top_n;
    wire [W-1:0] bot_w = p ? {bot_n[W-2:0], bot_n[W-1]} : bot_n;

    wire          port_we = !busy && row_we;
    wire          even_we = writing || (port_we && !row_addr[0]);
    wire          odd_we = writing || (port_we && row_addr[0]);
    wire [AW-1:0] even_wa = writing ? (p ? next_pair(k_q) : k_q) : port_addr;
    wire [AW-1:0] odd_wa = writing ? k_q : port_addr;
    wire [W-1:0]  even_wd = writing ? (p ? bot_w : top_w) : row_wdata;
    wire [W-1:0]  odd_wd = writing ? (p ? top_w : bot_w) : row_wdata;

    always @(posedge clk) begin
        if (even_we) even_rows[even_wa] <= even_wd;
        if (odd_we) odd_rows[odd_wa] <= odd_wd;
    end
endmodule
