// A board that takes board run requests over its UART (hardware/board-run-request.md; ADR-004 D4;
// ROADMAP Phase 10 item 3).
//
// The PC sends a 32-byte request: `NMLR`, version 1, the rule table, its inverse, the seed, the start
// phase, the step count and a CRC-16/CCITT-FALSE. The board draws a W x H state from xorshift32 seeded
// with the seed (cell i = lowest bit of the generator after i+1 draws, row by row), loads it on the
// start phase, hashes it, steps N times forward with the rule, hashes, N times back with the inverse,
// hashes, and answers
//
//     NML2 <W> <H> <rule> <seed> <phase> <steps> <start> <after forward> <after back>\r\n
//
// with each hash the 64-bit FNV-1a of computeStateHash in src/core/submission.ts, as nml_board_scan.v.
// It says `NMLH 1 <W> <H>` once after configuration and when it receives `NML?`, and refuses a request
// with `NMLE <code>`, the codes in the order of the contract: SHORT, CHECK, BUSY, VERSION, PHASE, SEED,
// STEPS, INVERSE. Requests are assembled into registers of their own, so one that arrives during a run,
// or while that run's line is being sent, is answered BUSY and the run goes on. Every line is sent
// whole. scripts/board-run.ts builds the requests (encodeBoardRunRequest) and the expected lines.
module nml_board_request #(
    parameter integer W = 64,
    parameter integer H = 64,
    parameter integer BAUD_DIV = 234,                    // 27 MHz / 234 = 115385 baud
    parameter integer RX_TIMEOUT = 2_700_000,            // 100 ms at 27 MHz
    parameter integer POR = 65535
) (
    input  wire clk,
    input  wire uart_rx,
    output wire uart_tx
);
    localparam integer HEADER = 25;
    localparam integer XW = (W > 1) ? $clog2(W) : 1;
    localparam integer YW = $clog2(H);

    // ---- the receiver and the request being assembled ---------------------------------------------
    wire [7:0] rx_byte;
    wire       rx_valid;
    wire       rx_frame_error;
    uart_rx #(.BAUD_DIV(BAUD_DIV)) receiver (
        .clk(clk), .rx(uart_rx), .data(rx_byte), .valid(rx_valid), .frame_error(rx_frame_error)
    );

    function [15:0] crc_byte(input [15:0] c, input [7:0] b);
        integer k;
        reg [15:0] x;
        begin
            x = c ^ {b, 8'd0};
            for (k = 0; k < 8; k = k + 1) x = x[15] ? ((x << 1) ^ 16'h1021) : (x << 1);
            crc_byte = x;
        end
    endfunction

    // nibble i of a table is entry i
    function inverse_ok(input [63:0] r, input [63:0] v);
        integer i;
        begin
            inverse_ok = 1'b1;
            for (i = 0; i < 16; i = i + 1)
                if (v[r[i * 4 +: 4] * 4 +: 4] != i) inverse_ok = 1'b0;
        end
    endfunction

    reg [5:0]  idx = 6'd0;                // bytes of the current request received so far
    reg [15:0] crc = 16'hffff;            // over the bytes received so far, up to byte 29
    reg [31:0] quiet = 32'd0;             // clocks since the last byte of an unfinished request
    reg [7:0]  q_version = 8'd0;
    reg [63:0] q_rule = 64'd0, q_inv = 64'd0;
    reg [31:0] q_seed = 32'd0, q_steps = 32'd0;
    reg [7:0]  q_phase = 8'd0;
    reg [15:0] q_check = 16'd0;
    reg        q_complete = 1'b0;         // a whole request is in the q_ registers

    // ---- the run --------------------------------------------------------------------------------
    reg [63:0] rule_r = 64'd0, inv_r = 64'd0;
    reg [31:0] seed_r = 32'd0, steps_r = 32'd0;
    reg        phase_r = 1'b0;
    reg        start_run = 1'b0;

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
        .clk(clk), .rule(rule_r), .inv_rule(inv_r),
        .start(eng_start), .backward(eng_back), .busy(eng_busy),
        .set_phase(eng_set_phase), .new_phase(phase_r), .phase(phase),
        .row_we(row_we), .row_addr(row_addr), .row_wdata(row_buf), .row_rdata(row_rdata)
    );

    // FNV-1a 64; prime 0x100000001b3 = 2^40 + 2^8 + 0xb3, so the product is a sum of shifts.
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

    localparam [3:0] S_POR = 0, S_IDLE = 1, S_GEN = 2, S_GEN_WRITE = 3, S_LOAD = 4, S_HEAD = 5,
                     S_ROW = 6, S_ROW_WAIT = 7, S_CELLS = 8, S_STEPS = 9;

    reg [3:0]    state = S_POR;
    reg [1:0]    which = 2'd0;            // 0: start, 1: after forward, 2: after back
    reg [31:0]   xs = 32'd0;
    reg [31:0]   count = 32'd0;
    reg [XW-1:0] x = {XW{1'b0}};
    reg [63:0]   h = 64'd0;
    reg [63:0]   hash0 = 64'd0, hash1 = 64'd0, hash2 = 64'd0;
    reg          hello_due = 1'b0;        // NMLH waits to be sent
    reg          result_due = 1'b0;       // NML2 waits to be sent
    reg          error_due = 1'b0;        // NMLE waits to be sent
    reg [2:0]    error_code = 3'd0;

    reg [31:0] xs_next;
    always @(*) begin
        xs_next = xs ^ (xs << 13);
        xs_next = xs_next ^ (xs_next >> 17);
        xs_next = xs_next ^ (xs_next << 5);
    end

    // ---- the lines ----------------------------------------------------------------------------
    localparam [2:0] E_SHORT = 0, E_CHECK = 1, E_BUSY = 2, E_VERSION = 3, E_PHASE = 4, E_SEED = 5,
                     E_STEPS = 6, E_INVERSE = 7;
    localparam [1:0] L_HELLO = 0, L_RESULT = 1, L_ERROR = 2;

    // decimal digits of v, most significant first; n is the count of digits
    function integer digits(input integer v);
        begin
            digits = (v >= 100) ? 3 : (v >= 10) ? 2 : 1;
        end
    endfunction
    function [7:0] digit(input integer v, input integer n, input integer i);
        integer p;
        begin
            p = (n - 1 - i == 2) ? 100 : (n - 1 - i == 1) ? 10 : 1;
            digit = 8'h30 + (v / p) % 10;
        end
    endfunction

    localparam integer WD = digits(W);
    localparam integer HD = digits(H);
    localparam integer SIZE_LEN = WD + 1 + HD;                     // "<W> <H>"
    localparam integer HELLO_LEN = 7 + SIZE_LEN + 2;               // "NMLH 1 " size CR LF
    localparam integer RESULT_LEN = 5 + SIZE_LEN + 1 + 87 + 2;     // "NML2 " size " " fields CR LF

    function [7:0] size_char(input integer i);
        begin
            if (i < WD) size_char = digit(W, WD, i);
            else if (i == WD) size_char = " ";
            else size_char = digit(H, HD, i - WD - 1);
        end
    endfunction

    function [7:0] hex(input [3:0] v);
        hex = (v < 10) ? (8'h30 + v) : (8'h57 + v);
    endfunction

    function [7:0] code_char(input [2:0] code, input integer i);
        reg [8*7-1:0] word;
        begin
            case (code)
                E_SHORT:   word = "SHORT  ";
                E_CHECK:   word = "CHECK  ";
                E_BUSY:    word = "BUSY   ";
                E_VERSION: word = "VERSION";
                E_PHASE:   word = "PHASE  ";
                E_SEED:    word = "SEED   ";
                E_STEPS:   word = "STEPS  ";
                default:   word = "INVERSE";
            endcase
            code_char = word[(6 - i) * 8 +: 8];
        end
    endfunction

    function integer code_len(input [2:0] code);
        begin
            case (code)
                E_SHORT, E_CHECK, E_PHASE, E_STEPS: code_len = 5;
                E_BUSY, E_SEED: code_len = 4;
                default: code_len = 7;
            endcase
        end
    endfunction

    // the 87 characters after "NML2 <W> <H> ": rule, seed, phase, steps and the three hashes
    function [7:0] fields_char(input integer i);
        begin
            if (i < 16) fields_char = hex(rule_r[(15 - i) * 4 +: 4]);
            else if (i == 16 || i == 25 || i == 27 || i == 36 || i == 53 || i == 70) fields_char = " ";
            else if (i < 25) fields_char = hex(seed_r[(24 - i) * 4 +: 4]);
            else if (i == 26) fields_char = phase_r ? "1" : "0";
            else if (i < 36) fields_char = hex(steps_r[(35 - i) * 4 +: 4]);
            else if (i < 53) fields_char = hex(hash0[(52 - i) * 4 +: 4]);
            else if (i < 70) fields_char = hex(hash1[(69 - i) * 4 +: 4]);
            else fields_char = hex(hash2[(86 - i) * 4 +: 4]);
        end
    endfunction

    function [7:0] line_char(input [1:0] kind, input [2:0] code, input integer i, input integer len);
        begin
            if (i == len - 2) line_char = 8'h0d;
            else if (i == len - 1) line_char = 8'h0a;
            else if (i < 3) line_char = (i == 0) ? "N" : (i == 1) ? "M" : "L";
            else if (i == 4) line_char = " ";
            else if (kind == L_HELLO) begin
                if (i == 3) line_char = "H";
                else if (i == 5) line_char = "1";
                else if (i == 6) line_char = " ";
                else line_char = size_char(i - 7);
            end else if (kind == L_RESULT) begin
                if (i == 3) line_char = "2";
                else if (i < 5 + SIZE_LEN) line_char = size_char(i - 5);
                else if (i == 5 + SIZE_LEN) line_char = " ";
                else line_char = fields_char(i - 6 - SIZE_LEN);
            end else begin
                if (i == 3) line_char = "E";
                else line_char = code_char(code, i - 5);
            end
        end
    endfunction

    reg         printing = 1'b0;
    reg  [1:0]  print_kind = L_HELLO;
    reg  [2:0]  print_code = 3'd0;
    reg  [7:0]  print_len = 8'd0;
    reg  [7:0]  pos = 8'd0;
    reg         tx_start = 1'b0;
    reg  [7:0]  tx_byte = 8'd0;
    wire        tx_busy;
    uart_tx #(.BAUD_DIV(BAUD_DIV)) transmitter (
        .clk(clk), .start(tx_start), .data(tx_byte), .busy(tx_busy), .tx(uart_tx)
    );

    // A run lasts until its line has been sent: its registers feed that line.
    wire run_busy = (state != S_IDLE && state != S_POR) || start_run || result_due
                    || (printing && print_kind == L_RESULT);

    // ---- assembling requests and sending lines -------------------------------------------------
    always @(posedge clk) begin
        start_run <= 1'b0;
        q_complete <= 1'b0;
        if (state == S_POR) begin
            idx <= 6'd0;
        end else if (rx_valid) begin
            quiet <= 32'd0;
            if (idx < 4) begin
                if (rx_byte == (idx == 0 ? "N" : idx == 1 ? "M" : idx == 2 ? "L" : "R")) begin
                    idx <= idx + 1;
                    crc <= crc_byte(idx == 0 ? 16'hffff : crc, rx_byte);
                end else if (idx == 3 && rx_byte == "?") begin
                    hello_due <= 1'b1;
                    idx <= 6'd0;
                end else if (rx_byte == "N") begin
                    idx <= 6'd1;
                    crc <= crc_byte(16'hffff, rx_byte);
                end else idx <= 6'd0;
            end else begin
                if (idx < 30) crc <= crc_byte(crc, rx_byte);
                if (idx == 4) q_version <= rx_byte;
                else if (idx < 13) q_rule[(idx - 5) * 8 +: 8] <= rx_byte;
                else if (idx < 21) q_inv[(idx - 13) * 8 +: 8] <= rx_byte;
                else if (idx < 25) q_seed[(idx - 21) * 8 +: 8] <= rx_byte;
                else if (idx == 25) q_phase <= rx_byte;
                else if (idx < 30) q_steps[(idx - 26) * 8 +: 8] <= rx_byte;
                else if (idx == 30) q_check[7:0] <= rx_byte;
                else q_check[15:8] <= rx_byte;
                if (idx == 31) begin
                    q_complete <= 1'b1;
                    idx <= 6'd0;
                end else idx <= idx + 1;
            end
        end else if (idx != 0) begin
            if (quiet == RX_TIMEOUT - 1) begin
                quiet <= 32'd0;
                idx <= 6'd0;
                error_due <= 1'b1;
                error_code <= E_SHORT;
            end else quiet <= quiet + 1;
        end

        if (q_complete) begin
            if (crc != q_check) begin error_due <= 1'b1; error_code <= E_CHECK; end
            else if (run_busy) begin error_due <= 1'b1; error_code <= E_BUSY; end
            else if (q_version != 8'd1) begin error_due <= 1'b1; error_code <= E_VERSION; end
            else if (q_phase > 8'd1) begin error_due <= 1'b1; error_code <= E_PHASE; end
            else if (q_seed == 32'd0) begin error_due <= 1'b1; error_code <= E_SEED; end
            else if (q_steps == 32'd0) begin error_due <= 1'b1; error_code <= E_STEPS; end
            else if (!inverse_ok(q_rule, q_inv)) begin error_due <= 1'b1; error_code <= E_INVERSE; end
            else begin
                rule_r <= q_rule;
                inv_r <= q_inv;
                seed_r <= q_seed;
                phase_r <= q_phase[0];
                steps_r <= q_steps;
                start_run <= 1'b1;
            end
        end

        // the printer sends one whole line at a time, then takes the next that is due
        tx_start <= 1'b0;
        if (printing && !tx_busy && !tx_start) begin
            tx_byte <= line_char(print_kind, print_code, pos, print_len);
            tx_start <= 1'b1;
            if (pos == print_len - 1) printing <= 1'b0;
            else pos <= pos + 1;
        end
        if (!printing && !tx_busy && !tx_start) begin
            if (result_due) begin
                printing <= 1'b1;
                print_kind <= L_RESULT;
                print_len <= RESULT_LEN;
                result_due <= 1'b0;
                pos <= 8'd0;
            end else if (error_due) begin
                printing <= 1'b1;
                print_kind <= L_ERROR;
                print_code <= error_code;
                print_len <= 5 + code_len(error_code) + 2;
                error_due <= 1'b0;
                pos <= 8'd0;
            end else if (hello_due) begin
                printing <= 1'b1;
                print_kind <= L_HELLO;
                print_len <= HELLO_LEN;
                hello_due <= 1'b0;
                pos <= 8'd0;
            end
        end
        if (state == S_POR && count == POR) hello_due <= 1'b1;
        if (state == S_CELLS && x == W - 1 && row_addr == H - 1 && which == 2'd2) result_due <= 1'b1;
    end

    // ---- the run ------------------------------------------------------------------------------
    task finish_hash(input [63:0] value);
        begin
            if (which == 2'd0) hash0 <= value;
            else if (which == 2'd1) hash1 <= value;
            else hash2 <= value;
            count <= 0;
            if (which == 2'd2) state <= S_IDLE;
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
        case (state)
            S_POR: begin
                if (count == POR) begin
                    count <= 0;
                    state <= S_IDLE;
                end else count <= count + 1;
            end
            S_IDLE: begin
                if (start_run) begin
                    xs <= seed_r;
                    x <= 0;
                    row_addr <= 0;
                    state <= S_GEN;
                end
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
                h <= fnv_step(h, header_byte(count, phase, rule_r));
                if (count == HEADER - 1) begin
                    count <= 0;
                    row_addr <= 0;
                    state <= S_ROW;
                end else count <= count + 1;
            end
            S_ROW: state <= S_ROW_WAIT;
            S_ROW_WAIT: begin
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
                    if (count < steps_r) begin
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
            default: state <= S_POR;
        endcase
    end
endmodule
