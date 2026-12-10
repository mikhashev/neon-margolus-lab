// Testbench for nml_board_suite: decodes its UART output and prints each of the first K lines as
// "BOARD <line>", for tests/rtl-engine.test.ts to compare with scripts/board-run.ts.
`timescale 1ns / 1ps
module tb_board_suite;
    parameter integer W = 16;
    parameter integer H = 8;
    parameter integer K = 1;
    parameter [64*K-1:0] RULES = 64'hF7B3D561E9A2C480;
    parameter [64*K-1:0] INV_RULES = 64'hF7B3D561E9A2C480;
    parameter [32*K-1:0] SEEDS = 32'h2545F491;
    parameter [K-1:0]    PHASES = 1'b0;
    parameter [32*K-1:0] STEPS = 32'd20;
    parameter integer BAUD_DIV = 8;

    reg  clk = 1'b0;
    wire tx;

    nml_board_suite #(.W(W), .H(H), .K(K), .RULES(RULES), .INV_RULES(INV_RULES), .SEEDS(SEEDS),
                      .PHASES(PHASES), .STEPS(STEPS), .BAUD_DIV(BAUD_DIV), .REPEAT(64), .POR(8)) dut (
        .clk(clk), .uart_tx(tx)
    );

    always #1 clk = ~clk;

    // 8N1 receiver: on a start bit, sample each data bit in the middle of its period.
    integer      phase_cnt = 0;
    integer      bit_idx = -1;
    reg  [7:0]   rx = 8'd0;
    reg  [8*80-1:0] line = 0;
    integer      chars = 0;
    integer      lines = 0;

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
                line <= 0;
                lines = lines + 1;
                if (lines == K) $finish;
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
