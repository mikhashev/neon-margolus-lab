// Audification on the board (docs/GLOSSARY.md; ROADMAP Phase 10 item 4): the local particle count of a
// region of the lattice, one forward step per audio sample, played through the board's MAX98357A
// amplifier over I2S, with the hash of the counts sent over the UART so the stream can be checked
// against scripts/audification.ts.
//
// The design draws the W x H start state from xorshift32 seeded with SEED (as nml_board_scan.v), loads
// it on partition phase PHASE and then, for every audio frame, plays the count of the region
// (X, Y, RW, RH; it wraps across the torus) and steps the lattice once with RULE. Sample k is the count
// after k steps. After SAMPLES samples it sends
//
//     NMLA <W> <H> <X> <Y> <RW> <RH> <rule> <seed> <phase> <samples> <countsHash>\r\n
//
// the six sizes as 4 hex digits, the rest as in NML2 lines, countsHash the 64-bit FNV-1a of the counts
// fed as 4 bytes little-endian each, and starts again from the seed. While it draws the start state it
// plays silence. The region's area RW * RH must be a power of two of at least 2: a sample is
// (count - area / 2) shifted to 16 bits, (2 * count - area) * 32768 / area, clamped to 32767, as
// scripts/audification.ts. For one cell area / 2 is 0 here, so an empty cell would play 0, not -32768;
// scripts/audification.ts board-line refuses that region.
//
// I2S as in Sipeed's audio example for this board: the bit clock is the 27 MHz clock divided by
// 2 * BCK_HALF (18: 1.5 MHz), a frame is 16 bits left then 16 right (the same sample in both), so the
// sample rate is 27 MHz / (64 * BCK_HALF) = 46,875 Hz. Word select is low for the left channel and
// changes one bit clock before the most significant bit; every output changes on the falling edge of
// the bit clock. pa_en is held high to enable the amplifier.
module nml_board_audification #(
    parameter integer W = 64,
    parameter integer H = 64,
    parameter [63:0] RULE = 64'hF7B3D561E9A2C480,
    parameter [31:0] SEED = 32'h2545F491,
    parameter        PHASE = 1'b0,
    parameter integer X = 0,
    parameter integer Y = 0,
    parameter integer RW = 16,
    parameter integer RH = 16,
    parameter [31:0] SAMPLES = 32'd46875,
    parameter integer BCK_HALF = 9,                      // 27 MHz / 18 = 1.5 MHz bit clock
    parameter integer BAUD_DIV = 234                     // 27 MHz / 234 = 115385 baud
) (
    input  wire clk,
    output wire uart_tx,
    output reg  hp_bck = 1'b0,
    output reg  hp_ws = 1'b0,
    output reg  hp_din = 1'b0,
    output wire pa_en
);
    localparam integer AREA = RW * RH;
    localparam integer AREA_LOG = $clog2(AREA);
    localparam integer SHIFT = 16 - AREA_LOG;
    localparam integer XW = (W > 1) ? $clog2(W) : 1;
    localparam integer YW = $clog2(H);

    assign pa_en = 1'b1;

    // ---- the engine -------------------------------------------------------------------------
    reg           eng_start = 1'b0;
    reg           eng_set_phase = 1'b0;
    reg           row_we = 1'b0;
    reg  [YW-1:0] row_addr = {YW{1'b0}};
    reg  [W-1:0]  row_buf = {W{1'b0}};
    wire [W-1:0]  row_rdata;
    wire          eng_busy;
    wire          phase;

    margolus_scan #(.W(W), .H(H)) engine (
        .clk(clk), .rule(RULE), .inv_rule(RULE),
        .start(eng_start), .backward(1'b0), .busy(eng_busy),
        .set_phase(eng_set_phase), .new_phase(PHASE), .phase(phase),
        .row_we(row_we), .row_addr(row_addr), .row_wdata(row_buf), .row_rdata(row_rdata)
    );

    // the region's cells of one row: the row turned right by X, its low RW bits
    wire [2*W-1:0] row_twice = {row_rdata, row_rdata};
    wire [W-1:0]   row_turned = row_twice[X +: W];
    function [15:0] popcount(input [W-1:0] v);
        integer i;
        begin
            popcount = 16'd0;
            for (i = 0; i < RW; i = i + 1) popcount = popcount + v[i];
        end
    endfunction

    function [63:0] fnv_step(input [63:0] h, input [7:0] b);
        reg [63:0] x;
        begin
            x = h ^ {56'd0, b};
            fnv_step = (x << 40) + (x << 8) + (x << 7) + (x << 5) + (x << 4) + (x << 1) + x;
        end
    endfunction

    // ---- the frame clock: one frame = 32 bit clocks = 64 * BCK_HALF clocks --------------------
    reg [15:0] bck_count = 16'd0;
    reg [4:0]  slot = 5'd0;              // bit clock of the frame, advanced on the falling edge
    reg [31:0] frame = 32'd0;            // {left, right}
    reg        prev_bit = 1'b0;
    reg [15:0] pcm = 16'd0;              // the sample of the next frame
    reg        frame_start = 1'b0;       // one clock, when slot 0 begins

    always @(posedge clk) begin
        frame_start <= 1'b0;
        if (bck_count == 2 * BCK_HALF - 1) bck_count <= 16'd0;
        else bck_count <= bck_count + 1;
        if (bck_count == BCK_HALF - 1) hp_bck <= 1'b1;             // rising edge: the amplifier samples
        if (bck_count == 2 * BCK_HALF - 1) begin                   // falling edge: outputs change
            hp_bck <= 1'b0;
            if (slot == 5'd31) begin
                slot <= 5'd0;
                frame <= {pcm, pcm};
                frame_start <= 1'b1;
                hp_din <= prev_bit;              // right channel's last bit, one clock late
                prev_bit <= pcm[15];
            end else begin
                slot <= slot + 1;
                hp_din <= prev_bit;
                prev_bit <= frame[30 - slot];
            end
            hp_ws <= (slot == 5'd15) ? 1'b1 : (slot == 5'd31) ? 1'b0 : hp_ws;   // left in slots 0-15
        end
    end

    // ---- sequencer -----------------------------------------------------------------------
    localparam [3:0] S_SEED = 0, S_GEN = 1, S_GEN_WRITE = 2, S_WAIT = 3, S_STEP = 4, S_STEP_WAIT = 5,
                     S_ROW = 6, S_ROW_WAIT = 7, S_HASH = 8, S_DONE = 9;

    reg [3:0]    state = S_SEED;
    reg [31:0]   xs = 32'd0;
    reg [XW-1:0] x = {XW{1'b0}};
    reg [7:0]    ry = 8'd0;
    reg [15:0]   count = 16'd0;          // the count being taken
    reg [15:0]   ready = 16'd0;          // the count of the next sample
    reg          have_ready = 1'b0;
    reg [31:0]   index = 32'd0;          // samples played since the start state
    reg [63:0]   hash = 64'hcbf29ce484222325;
    reg [1:0]    hbyte = 2'd0;
    reg          line_due = 1'b0;
    reg [63:0]   line_hash = 64'd0;
    reg          printing = 1'b0;
    wire         line_taken = line_due && !printing;

    reg [31:0] xs_next;
    always @(*) begin
        xs_next = xs ^ (xs << 13);
        xs_next = xs_next ^ (xs_next >> 17);
        xs_next = xs_next ^ (xs_next << 5);
    end

    wire signed [31:0] scaled = ($signed({15'd0, ready}) - AREA / 2) <<< SHIFT;
    wire [15:0] pcm_of_ready = (scaled > 32767) ? 16'h7fff : scaled[15:0];

    always @(posedge clk) begin
        eng_start <= 1'b0;
        eng_set_phase <= 1'b0;
        row_we <= 1'b0;
        if (frame_start) begin
            // the frame that begins now plays pcm; the next one plays the count taken meanwhile
            if (have_ready) begin
                pcm <= pcm_of_ready;
                have_ready <= 1'b0;
            end else pcm <= 16'd0;
        end
        case (state)
            S_SEED: begin
                xs <= SEED;
                x <= 0;
                row_addr <= 0;
                index <= 0;
                hash <= 64'hcbf29ce484222325;
                state <= S_GEN;
            end
            S_GEN: begin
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
                    ry <= 0;
                    count <= 0;
                    row_addr <= Y;
                    state <= S_ROW;              // the first sample is the start state
                end else begin
                    row_addr <= row_addr + 1'b1;
                    state <= S_GEN;
                end
            end
            S_ROW: state <= S_ROW_WAIT;           // row_addr is presented to the engine
            S_ROW_WAIT: begin                     // row_rdata shows it now
                count <= count + popcount(row_turned);
                if (ry == RH - 1) begin
                    hbyte <= 0;
                    state <= S_HASH;
                end else begin
                    ry <= ry + 1;
                    row_addr <= (row_addr == H - 1) ? {YW{1'b0}} : row_addr + 1'b1;
                    state <= S_ROW;
                end
            end
            S_HASH: begin                         // count is complete: hash its 4 bytes
                hash <= fnv_step(hash, (hbyte == 0) ? count[7:0] : (hbyte == 1) ? count[15:8] : 8'd0);
                if (hbyte == 3) state <= S_WAIT;
                else hbyte <= hbyte + 1;
            end
            S_WAIT: begin                         // hand the count to the next frame
                if (!have_ready && !frame_start) begin
                    ready <= count;
                    have_ready <= 1'b1;
                    index <= index + 1;
                    if (index + 1 == SAMPLES) begin
                        line_hash <= hash;
                        line_due <= 1'b1;
                        state <= S_DONE;
                    end else state <= S_STEP;
                end
            end
            S_STEP: begin
                if (!eng_busy && !eng_start) begin
                    eng_start <= 1'b1;
                    state <= S_STEP_WAIT;
                end
            end
            S_STEP_WAIT: begin
                if (!eng_busy && !eng_start) begin
                    ry <= 0;
                    count <= 0;
                    row_addr <= Y;
                    state <= S_ROW;
                end
            end
            S_DONE: begin                         // the last sample is played, then start again
                if (!line_due && !have_ready) state <= S_SEED;
            end
            default: state <= S_SEED;
        endcase
        if (line_taken) line_due <= 1'b0;
    end

    // ---- the line -----------------------------------------------------------------------------
    localparam integer LINE = 90;
    function [7:0] hex(input [3:0] v);
        hex = (v < 10) ? (8'h30 + v) : (8'h57 + v);
    endfunction
    function [7:0] line_char(input integer i, input [63:0] hv);
        reg [15:0] size;
        begin
            if (i == LINE - 2) line_char = 8'h0d;
            else if (i == LINE - 1) line_char = 8'h0a;
            else if (i < 4) line_char = (i == 0) ? "N" : (i == 1) ? "M" : (i == 2) ? "L" : "A";
            else if (i == 4 || i == 9 || i == 14 || i == 19 || i == 24 || i == 29 || i == 34 || i == 51
                     || i == 60 || i == 62 || i == 71) line_char = " ";
            else if (i < 34) begin
                case ((i - 5) / 5)
                    0: size = W;
                    1: size = H;
                    2: size = X;
                    3: size = Y;
                    4: size = RW;
                    default: size = RH;
                endcase
                line_char = hex(size[(3 - (i - 5) % 5) * 4 +: 4]);
            end
            else if (i < 51) line_char = hex(RULE[(50 - i) * 4 +: 4]);
            else if (i < 60) line_char = hex(SEED[(59 - i) * 4 +: 4]);
            else if (i == 61) line_char = PHASE ? "1" : "0";
            else if (i < 71) line_char = hex(SAMPLES[(70 - i) * 4 +: 4]);
            else line_char = hex(hv[(87 - i) * 4 +: 4]);
        end
    endfunction

    reg  [6:0] pos = 7'd0;
    reg        tx_start = 1'b0;
    reg  [7:0] tx_byte = 8'd0;
    reg  [63:0] print_hash = 64'd0;
    wire       tx_busy;
    uart_tx #(.BAUD_DIV(BAUD_DIV)) transmitter (
        .clk(clk), .start(tx_start), .data(tx_byte), .busy(tx_busy), .tx(uart_tx)
    );

    always @(posedge clk) begin
        tx_start <= 1'b0;
        if (line_taken) begin
            printing <= 1'b1;
            print_hash <= line_hash;
            pos <= 7'd0;
        end else if (printing && !tx_busy && !tx_start) begin
            tx_byte <= line_char(pos, print_hash);
            tx_start <= 1'b1;
            if (pos == LINE - 1) printing <= 1'b0;
            else pos <= pos + 1;
        end
    end
endmodule
