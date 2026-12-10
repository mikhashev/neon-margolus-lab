// A suite of board runs on the scan engine (ADR-004 D4; ROADMAP Phase 10, step (b) of Mike #96).
//
// The same runs and the same line as nml_board_suite.v, on margolus_scan.v instead of
// margolus_torus.v: for each of K runs c the design draws a W x H state from xorshift32 seeded with
// SEEDS[c] (cell i = lowest bit of the generator after i+1 draws, row by row), loads it on
// partition phase PHASES[c], hashes it, steps STEPS[c] times forward with RULES[c], hashes, steps
// as many times backward with INV_RULES[c], hashes, and prints
//
//     NML1 <c, two hex digits> <hash of the start> <hash after forward> <hash after back>\r\n
//
// The scan engine reads its rule when a step starts, so all K runs, of any rules, share one
// bitstream. After the last run it waits REPEAT cycles and starts again. Each hash is the 64-bit
// FNV-1a of computeStateHash in src/core/submission.ts. scripts/board-run.ts writes the parameters
// and recomputes every line with MargolusEngine. Nothing is received from the host.
module nml_board_scan #(
    parameter integer W = 64,
    parameter integer H = 64,
    parameter integer K = 1,
    parameter [64*K-1:0] RULES = 64'hF7B3D561E9A2C480,
    parameter [64*K-1:0] INV_RULES = 64'hF7B3D561E9A2C480,
    parameter [32*K-1:0] SEEDS = 32'h2545F491,
    parameter [K-1:0]    PHASES = 1'b0,
    parameter [32*K-1:0] STEPS = 32'd1000,
    parameter integer BAUD_DIV = 234,                    // 27 MHz / 234 = 115385 baud
    parameter integer REPEAT = 13_500_000,               // half a second at 27 MHz
    parameter integer POR = 65535
) (
    input  wire clk,
    output wire uart_tx
);
    localparam integer HEADER = 25;
    localparam integer XW = (W > 1) ? $clog2(W) : 1;
    localparam integer YW = $clog2(H);

    // ---- the run being made ---------------------------------------------------------------------
    reg  [7:0]  run = 8'd0;
    wire [63:0] rule_c = RULES[run * 64 +: 64];
    wire [63:0] inv_c = INV_RULES[run * 64 +: 64];
    wire [31:0] seed_c = SEEDS[run * 32 +: 32];
    wire        phase_c = PHASES[run];
    wire [31:0] steps_c = STEPS[run * 32 +: 32];

    // ---- the engine -------------------------------------------------------------------------
    reg           eng_start = 1'b0;
    reg           eng_back = 1'b0;
    reg           eng_set_phase = 1'b0;
    reg           row_we = 1'b0;
    reg  [YW-1:0] row_addr = {YW{1'b0}};
    reg  [W-1:0]  row_buf = {W{1'b0}};
    wire [W-1:0]  row_rdata;
    wire          eng_busy;
    wire          phase;

    margolus_scan #(.W(W), .H(H)) engine (
        .clk(clk), .rule(rule_c), .inv_rule(inv_c),
        .start(eng_start), .backward(eng_back), .busy(eng_busy),
        .set_phase(eng_set_phase), .new_phase(phase_c), .phase(phase),
        .row_we(row_we), .row_addr(row_addr), .row_wdata(row_buf), .row_rdata(row_rdata)
    );

    // ---- FNV-1a 64 over computeStateHash's byte stream ----------------------------------------
    // prime 0x100000001b3 = 2^40 + 2^8 + 0xb3, so the product is a sum of shifts.
    function [63:0] fnv_step(input [63:0] h, input [7:0] b);
        reg [63:0] x;
        begin
            x = h ^ {56'd0, b};
            fnv_step = (x << 40) + (x << 8) + (x << 7) + (x << 5) + (x << 4) + (x << 1) + x;
        end
    endfunction

    function [7:0] header_byte(input integer i, input p, input [63:0] r);
        begin
            case (i)
                0: header_byte = W[7:0];
                1: header_byte = W[15:8];
                2: header_byte = W[23:16];
                3: header_byte = W[31:24];
                4: header_byte = H[7:0];
                5: header_byte = H[15:8];
                6: header_byte = H[23:16];
                7: header_byte = H[31:24];
                8: header_byte = {7'd0, p};
                default: header_byte = {4'd0, r[(i - 9) * 4 +: 4]};
            endcase
        end
    endfunction

    // ---- sequencer ----------------------------------------------------------------------------
    localparam [3:0] S_POR = 0, S_SEED = 1, S_GEN = 2, S_GEN_WRITE = 3, S_LOAD = 4, S_HEAD = 5,
                     S_ROW = 6, S_ROW_WAIT = 7, S_CELLS = 8, S_STEPS = 9, S_PRINT = 10, S_WAIT = 11;

    reg [3:0]    state = S_POR;
    reg [1:0]    which = 2'd0;          // 0: start, 1: after forward, 2: after back
    reg [31:0]   xs = 32'd0;
    reg [31:0]   count = 32'd0;
    reg [XW-1:0] x = {XW{1'b0}};
    reg [63:0]   h = 64'd0;
    reg [63:0]   hash0 = 64'd0, hash1 = 64'd0, hash2 = 64'd0;

    // printer
    localparam integer LINE = 60;     // "NML1 " + 2 hex + " " + 3 x 16 hex + 2 spaces + "\r\n"
    reg  [5:0]  pos = 6'd0;
    reg         tx_start = 1'b0;
    reg  [7:0]  tx_byte = 8'd0;
    wire        tx_busy;

    function [7:0] hex(input [3:0] v);
        hex = (v < 10) ? (8'h30 + v) : (8'h57 + v);
    endfunction

    function [7:0] line_char(input [5:0] i, input [7:0] n, input [63:0] a, input [63:0] b, input [63:0] c);
        begin
            if (i == 0) line_char = "N";
            else if (i == 1) line_char = "M";
            else if (i == 2) line_char = "L";
            else if (i == 3) line_char = "1";
            else if (i == 4 || i == 7 || i == 24 || i == 41) line_char = " ";
            else if (i == 5) line_char = hex(n[7:4]);
            else if (i == 6) line_char = hex(n[3:0]);
            else if (i < 24) line_char = hex(a[(23 - i) * 4 +: 4]);
            else if (i < 41) line_char = hex(b[(40 - i) * 4 +: 4]);
            else if (i < 58) line_char = hex(c[(57 - i) * 4 +: 4]);
            else if (i == 58) line_char = 8'h0d;
            else line_char = 8'h0a;
        end
    endfunction

    reg [31:0] xs_next;
    always @(*) begin
        xs_next = xs ^ (xs << 13);
        xs_next = xs_next ^ (xs_next >> 17);
        xs_next = xs_next ^ (xs_next << 5);
    end

    // Store the finished hash and go on to the next stage of the run.
    task finish_hash(input [63:0] value);
        begin
            if (which == 2'd0) hash0 <= value;
            else if (which == 2'd1) hash1 <= value;
            else hash2 <= value;
            count <= 0;
            if (which == 2'd2) state <= S_PRINT;
            else begin
                eng_back <= (which == 2'd1);
                state <= S_STEPS;
            end
        end
    endtask

    always @(posedge clk) begin
        eng_start <= 1'b0;
        eng_set_phase <= 1'b0;
        row_we <= 1'b0;
        tx_start <= 1'b0;
        case (state)
            S_POR: begin
                if (count == POR) begin
                    count <= 0;
                    run <= 8'd0;
                    state <= S_SEED;
                end else count <= count + 1;
            end
            S_SEED: begin
                xs <= seed_c;
                x <= 0;
                row_addr <= 0;
                state <= S_GEN;
            end
            S_GEN: begin
                // Cell (x, y) ends in bit x after W shifts: the row's first draw shifts all the way down.
                xs <= xs_next;
                row_buf <= {xs_next[0], row_buf[W-1:1]};
                if (x == W - 1) begin
                    x <= 0;
                    row_we <= 1'b1;
                    state <= S_GEN_WRITE;
                end else x <= x + 1'b1;
            end
            S_GEN_WRITE: begin
                // row_we is high in this clock and writes row_buf to row_addr.
                if (row_addr == H - 1) begin
                    eng_set_phase <= 1'b1;
                    state <= S_LOAD;
                end else begin
                    row_addr <= row_addr + 1'b1;
                    state <= S_GEN;
                end
            end
            S_LOAD: begin
                which <= 2'd0;
                h <= 64'hcbf29ce484222325;
                count <= 0;
                state <= S_HEAD;
            end
            S_HEAD: begin
                h <= fnv_step(h, header_byte(count, phase, rule_c));
                if (count == HEADER - 1) begin
                    count <= 0;
                    row_addr <= 0;
                    state <= S_ROW;
                end else count <= count + 1;
            end
            S_ROW: state <= S_ROW_WAIT;           // row_addr is presented to the engine
            S_ROW_WAIT: begin                     // row_rdata shows it now
                row_buf <= row_rdata;
                x <= 0;
                state <= S_CELLS;
            end
            S_CELLS: begin
                h <= fnv_step(h, {7'd0, row_buf[0]});
                row_buf <= {1'b0, row_buf[W-1:1]};
                if (x == W - 1) begin
                    if (row_addr == H - 1) finish_hash(fnv_step(h, {7'd0, row_buf[0]}));
                    else begin
                        row_addr <= row_addr + 1'b1;
                        state <= S_ROW;
                    end
                end else x <= x + 1'b1;
            end
            S_STEPS: begin
                if (!eng_busy && !eng_start) begin
                    if (count < steps_c) begin
                        eng_start <= 1'b1;
                        count <= count + 1;
                    end else begin
                        which <= which + 1;
                        h <= 64'hcbf29ce484222325;
                        count <= 0;
                        state <= S_HEAD;
                    end
                end
            end
            S_PRINT: begin
                if (!tx_busy && !tx_start) begin
                    tx_byte <= line_char(pos, run, hash0, hash1, hash2);
                    tx_start <= 1'b1;
                    if (pos == LINE - 1) begin
                        pos <= 0;
                        count <= 0;
                        if (run == K - 1) begin
                            run <= 8'd0;
                            state <= S_WAIT;
                        end else begin
                            run <= run + 1;
                            state <= S_SEED;
                        end
                    end else pos <= pos + 1;
                end
            end
            S_WAIT: begin
                if (count == REPEAT) begin
                    count <= 0;
                    state <= S_SEED;
                end else count <= count + 1;
            end
            default: state <= S_POR;
        endcase
    end

    // ---- 8N1 transmitter ------------------------------------------------------------------------
    reg [9:0]  shreg = 10'h3ff;
    reg [3:0]  bits = 4'd0;
    reg [15:0] bcnt = 16'd0;
    assign tx_busy = (bits != 0);
    assign uart_tx = shreg[0];

    always @(posedge clk) begin
        if (tx_start && bits == 0) begin
            shreg <= {1'b1, tx_byte, 1'b0};
            bits <= 4'd10;
            bcnt <= 16'd0;
        end else if (bits != 0) begin
            if (bcnt == BAUD_DIV - 1) begin
                bcnt <= 16'd0;
                shreg <= {1'b1, shreg[9:1]};
                bits <= bits - 1;
            end else bcnt <= bcnt + 1;
        end
    end
endmodule
