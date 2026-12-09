// Testbench for nml_board_run: decodes its UART output and prints the first line as
// "BOARD <line>", for tests/rtl-engine.test.ts to compare with scripts/board-run.ts.
`timescale 1ns / 1ps
module tb_board_run;
    parameter integer W = 16;
    parameter integer H = 8;
    parameter integer N = 20;
    parameter integer BAUD_DIV = 4;

    reg  clk = 1'b0;
    wire tx;

    nml_board_run #(.W(W), .H(H), .N(N), .BAUD_DIV(BAUD_DIV), .REPEAT(64), .POR(8)) dut (
        .clk(clk), .uart_tx(tx)
    );

    always #1 clk = ~clk;

    // 8N1 receiver: on a start bit, sample each data bit in the middle of its period.
    integer      phase_cnt = 0;
    integer      bit_idx = -1;
    reg  [7:0]   rx = 8'd0;
    reg  [8*80-1:0] line = 0;
    integer      chars = 0;

    always @(posedge clk) begin
        if (bit_idx < 0) begin
            if (tx == 1'b0) begin
                bit_idx <= 0;
                phase_cnt <= BAUD_DIV + BAUD_DIV / 2;
            end
        end else if (phase_cnt > 1) begin
            phase_cnt <= phase_cnt - 1;
        end else if (bit_idx < 8) begin
            rx <= {tx, rx[7:1]};
            bit_idx <= bit_idx + 1;
            phase_cnt <= BAUD_DIV;
        end else begin
            // stop bit
            bit_idx <= -1;
            if (rx == 8'h0a) begin
                $display("BOARD %0s", line);
                $finish;
            end else if (rx != 8'h0d) begin
                line <= {line[8*79-1:0], rx};
                chars <= chars + 1;
            end
        end
    end

    initial begin
        #(2 * 200_000_000);
        $display("BOARD TIMEOUT");
        $finish;
    end
endmodule
