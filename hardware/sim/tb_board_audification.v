// Testbench for nml_board_audification: decodes the I2S stream the way the amplifier reads it
// (bits taken on the rising edge of the bit clock, word select low for the left channel, the most
// significant bit one bit clock after word select changes) and the UART line, and prints both so the
// test can compare them with scripts/audification.ts. Plain Verilog-2001, Icarus Verilog and Verilator.
// Prints "PCM <left>" per frame, "MISMATCH" if a right sample differs from its left one, "LINE <text>"
// for the UART line, and "TB DONE" after LINES lines.
`timescale 1ns / 1ps
module tb_board_audification;
    parameter integer W = 16;
    parameter integer H = 8;
    parameter [63:0] RULE = 64'hF7B3D561E9A2C480;
    parameter [31:0] SEED = 32'h2545F491;
    parameter        PHASE = 1'b0;
    parameter integer X = 13;
    parameter integer Y = 6;
    parameter integer RW = 4;
    parameter integer RH = 4;
    parameter [31:0] SAMPLES = 32'd40;
    parameter integer BCK_HALF = 2;
    parameter integer BAUD_DIV = 8;
    parameter integer LINES = 1;

    reg  clk = 1'b0;
    wire tx, bck, ws, din, pa_en;
    always #1 clk = ~clk;

    nml_board_audification #(.W(W), .H(H), .RULE(RULE), .SEED(SEED), .PHASE(PHASE), .X(X), .Y(Y),
        .RW(RW), .RH(RH), .SAMPLES(SAMPLES), .BCK_HALF(BCK_HALF), .BAUD_DIV(BAUD_DIV)) dut (
        .clk(clk), .uart_tx(tx), .hp_bck(bck), .hp_ws(ws), .hp_din(din), .pa_en(pa_en)
    );

    // I2S
    reg        ws_prev = 1'b0;
    integer    nbit = 99;
    reg [15:0] word = 16'd0;
    reg [15:0] left = 16'd0;
    // The bit taken where word select changes is the last bit of the word before the change.
    always @(posedge bck) begin
        word = {word[14:0], din};
        nbit = nbit + 1;
        if (ws != ws_prev) begin
            if (nbit == 16) begin
                if (!ws_prev) begin
                    left = word;
                    $display("PCM %h", word);
                end else if (word !== left) $display("MISMATCH %h %h", left, word);
            end
            nbit = 0;
        end
        ws_prev = ws;
    end

    // UART
    task automatic wait_clocks(input integer n);
        integer c;
        begin
            for (c = 0; c < n; c = c + 1) @(posedge clk);
        end
    endtask
    // A line is printed whole when its LF arrives, so PCM lines cannot split it.
    integer s, k, len = 0, lines = 0;
    reg [7:0] ch;
    reg [7:0] linebuf [0:127];
    initial begin
        forever begin
            @(negedge tx);
            wait_clocks(BAUD_DIV + BAUD_DIV / 2);
            for (s = 0; s < 8; s = s + 1) begin
                ch[s] = tx;
                if (s < 7) wait_clocks(BAUD_DIV);
            end
            if (ch == 8'h0a) begin
                $write("LINE ");
                for (k = 0; k < len; k = k + 1) $write("%c", linebuf[k]);
                $write("\n");
                len = 0;
                lines = lines + 1;
            end else if (ch != 8'h0d && len < 128) begin
                linebuf[len] = ch;
                len = len + 1;
            end
            wait_clocks(BAUD_DIV);
        end
    end

    initial begin
        if (pa_en !== 1'b1) $display("PA_EN LOW");
        wait (lines == LINES);
        wait_clocks(64 * BCK_HALF * 4);
        $display("TB DONE %0d", lines);
        $finish;
    end

    initial begin
        #(2 * 20_000_000);
        $display("TB TIMEOUT");
        $finish;
    end
endmodule
