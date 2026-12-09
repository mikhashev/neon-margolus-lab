// One board run of the Margolus engine (ADR-004 D4), reported over the board's UART.
//
// After power-up the design draws a W x H state from a xorshift32 generator seeded with SEED
// (cell i = lowest bit of the generator after i+1 draws), loads it on partition phase 0, hashes
// it, steps N times forward with RULE, hashes, steps N times backward with INV_RULE, hashes, and
// then prints one line every REPEAT clock cycles:
//
//     NML0 <hash of the start> <hash after N forward> <hash after N back>\r\n
//
// Each hash is the 64-bit FNV-1a of computeStateHash in src/core/submission.ts: width and height
// as little-endian uint32, the phase byte, the 16 rule bytes, then one byte per cell. The host
// recomputes all three with MargolusEngine (scripts/board-run.ts); the third must equal the first.
// Nothing is received from the host, and no button is used.
module nml_board_run #(
    // 32 x 32 fits the GW2AR-18; 64 x 64 with this one-step-per-clock engine needs about 134% of
    // its LUT4 and 107% of its flip-flops (nextpnr, 2026-12-10).
    parameter integer W = 32,
    parameter integer H = 32,
    parameter integer N = 1000,
    parameter [31:0]  SEED = 32'h2545F491,
    parameter [63:0]  RULE = 64'hF7B3D561E9A2C480,      // hpp_gas, nibble i = table[i]
    parameter [63:0]  INV_RULE = 64'hF7B3D561E9A2C480,  // hpp_gas is its own inverse
    parameter integer BAUD_DIV = 234,                    // 27 MHz / 234 = 115385 baud
    parameter integer REPEAT = 13_500_000,               // half a second at 27 MHz
    parameter integer POR = 65535
) (
    input  wire clk,
    output wire uart_tx
);
    localparam integer CELLS = W * H;
    localparam integer HEADER = 25;

    // ---- the engine -------------------------------------------------------------------------
    reg              eng_load = 1'b0;
    reg              eng_step = 1'b0;
    reg              eng_back = 1'b0;
    reg  [CELLS-1:0] init_cells = {CELLS{1'b0}};
    wire [CELLS-1:0] cells;
    wire             phase;

    margolus_torus #(.W(W), .H(H)) engine (
        .clk(clk), .rule(RULE), .inv_rule(INV_RULE),
        .load(eng_load), .load_cells(init_cells), .load_phase(1'b0),
        .step(eng_step), .backward(eng_back), .cells(cells), .phase(phase)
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

    function [7:0] header_byte(input integer i, input p);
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
                default: header_byte = {4'd0, RULE[(i - 9) * 4 +: 4]};
            endcase
        end
    endfunction

    // ---- sequencer ----------------------------------------------------------------------------
    localparam [3:0] S_POR = 0, S_GEN = 1, S_LOAD = 2, S_HASH = 3, S_FWD = 4, S_BACK = 5,
                     S_PRINT = 6, S_WAIT = 7;

    reg [3:0]  state = S_POR;
    reg [1:0]  which = 2'd0;          // 0: start, 1: after forward, 2: after back
    reg [31:0] xs = SEED;
    reg [31:0] count = 32'd0;
    reg [63:0] h = 64'd0;
    reg [63:0] hash0 = 64'd0, hash1 = 64'd0, hash2 = 64'd0;

    // printer
    localparam integer LINE = 57;     // "NML0 " + 3 x 16 hex + 2 spaces + "\r\n"
    reg  [5:0]  pos = 6'd0;
    reg         tx_start = 1'b0;
    reg  [7:0]  tx_byte = 8'd0;
    wire        tx_busy;

    function [7:0] hex(input [3:0] v);
        hex = (v < 10) ? (8'h30 + v) : (8'h57 + v);
    endfunction

    function [7:0] line_char(input [5:0] i, input [63:0] a, input [63:0] b, input [63:0] c);
        begin
            if (i == 0) line_char = "N";
            else if (i == 1) line_char = "M";
            else if (i == 2) line_char = "L";
            else if (i == 3) line_char = "0";
            else if (i == 4 || i == 21 || i == 38) line_char = " ";
            else if (i < 21) line_char = hex(a[(20 - i) * 4 +: 4]);
            else if (i < 38) line_char = hex(b[(37 - i) * 4 +: 4]);
            else if (i < 55) line_char = hex(c[(54 - i) * 4 +: 4]);
            else if (i == 55) line_char = 8'h0d;
            else line_char = 8'h0a;
        end
    endfunction

    // The hash after this cycle's byte, so a finished hash is stored in the cycle it completes.
    wire [7:0]  hash_byte = (count < HEADER) ? header_byte(count, phase) : {7'd0, cells[count - HEADER]};
    wire [63:0] h_next = fnv_step(h, hash_byte);

    reg [31:0] xs_next;
    always @(*) begin
        xs_next = xs ^ (xs << 13);
        xs_next = xs_next ^ (xs_next >> 17);
        xs_next = xs_next ^ (xs_next << 5);
    end

    always @(posedge clk) begin
        eng_load <= 1'b0;
        eng_step <= 1'b0;
        tx_start <= 1'b0;
        case (state)
            S_POR: begin
                if (count == POR) begin
                    count <= 0;
                    state <= S_GEN;
                end else count <= count + 1;
            end
            S_GEN: begin
                // Cell i ends in bit i after CELLS shifts: the first draw shifts all the way down.
                xs <= xs_next;
                init_cells <= {xs_next[0], init_cells[CELLS-1:1]};
                if (count == CELLS - 1) begin
                    count <= 0;
                    eng_load <= 1'b1;
                    state <= S_LOAD;
                end else count <= count + 1;
            end
            S_LOAD: begin
                which <= 2'd0;
                h <= 64'hcbf29ce484222325;
                count <= 0;
                state <= S_HASH;
            end
            S_HASH: begin
                h <= h_next;
                if (count == HEADER + CELLS - 1) begin
                    if (which == 2'd0) hash0 <= h_next;
                    else if (which == 2'd1) hash1 <= h_next;
                    else hash2 <= h_next;
                    count <= 0;
                    state <= (which == 2'd0) ? S_FWD : (which == 2'd1) ? S_BACK : S_PRINT;
                end else count <= count + 1;
            end
            S_FWD, S_BACK: begin
                if (count < N) begin
                    eng_step <= 1'b1;
                    eng_back <= (state == S_BACK);
                    count <= count + 1;
                end else begin
                    which <= which + 1;
                    h <= 64'hcbf29ce484222325;
                    count <= 0;
                    state <= S_HASH;
                end
            end
            S_PRINT: begin
                if (!tx_busy && !tx_start) begin
                    tx_byte <= line_char(pos, hash0, hash1, hash2);
                    tx_start <= 1'b1;
                    if (pos == LINE - 1) begin
                        pos <= 0;
                        count <= 0;
                        state <= S_WAIT;
                    end else pos <= pos + 1;
                end
            end
            S_WAIT: begin
                if (count == REPEAT) begin
                    count <= 0;
                    state <= S_PRINT;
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
