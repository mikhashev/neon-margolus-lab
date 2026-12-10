// Testbench for nml_board_request (hardware/board-run-request.md, section 5). It plays a script on
// the board's uart_rx and prints everything the board sends on uart_tx, so the test can compare the
// lines with scripts/board-run.ts. Plain Verilog-2001, run by Icarus Verilog and by Verilator.
//
//   SCRIPT : one 32-bit word a step, op in bits 31-24, argument below:
//            0 send the byte arg[7:0]; 1 wait arg clocks; 2 wait until arg lines have come in all;
//            3 end
// Prints each line the board sends as "LINE <text>", then "TB DONE <lines>".
`timescale 1ns / 1ps
module tb_board_request;
    parameter integer W = 16;
    parameter integer H = 8;
    parameter integer BAUD_DIV = 8;
    parameter integer RX_TIMEOUT = 400;
    parameter integer STEPS_MAX = 512;            // script length
    parameter SCRIPT = "script.hex";

    reg  clk = 1'b0;
    reg  rx = 1'b1;
    wire tx;
    always #1 clk = ~clk;

    nml_board_request #(.W(W), .H(H), .BAUD_DIV(BAUD_DIV), .RX_TIMEOUT(RX_TIMEOUT), .POR(64)) dut (
        .clk(clk), .uart_rx(rx), .uart_tx(tx)
    );

    reg [31:0] script [0:STEPS_MAX-1];
    integer lines = 0;
    integer pc = 0;
    reg done = 1'b0;

    task automatic wait_clocks(input integer n);
        integer c;
        begin
            for (c = 0; c < n; c = c + 1) @(posedge clk);
        end
    endtask

    task automatic send_byte(input [7:0] b);
        integer j;
        begin
            rx = 1'b0;
            wait_clocks(BAUD_DIV);
            for (j = 0; j < 8; j = j + 1) begin
                rx = b[j];
                wait_clocks(BAUD_DIV);
            end
            rx = 1'b1;
            wait_clocks(BAUD_DIV);
        end
    endtask

    // The PC's receiver: decode each byte of tx and print the lines.
    integer s;
    reg [7:0] ch;
    reg at_line_start = 1'b1;
    initial begin
        forever begin
            @(negedge tx);
            wait_clocks(BAUD_DIV + BAUD_DIV / 2);
            for (s = 0; s < 8; s = s + 1) begin
                ch[s] = tx;
                if (s < 7) wait_clocks(BAUD_DIV);
            end
            if (at_line_start) $write("LINE ");
            at_line_start = 1'b0;
            if (ch == 8'h0a) begin
                $write("\n");
                lines = lines + 1;
                at_line_start = 1'b1;
            end else if (ch != 8'h0d) $write("%c", ch);
            wait_clocks(BAUD_DIV);
        end
    end

    initial begin
        $readmemh(SCRIPT, script);
        while (!done) begin
            case (script[pc][31:24])
                8'd0: send_byte(script[pc][7:0]);
                8'd1: wait_clocks(script[pc][23:0]);
                8'd2: while (lines < script[pc][23:0]) @(posedge clk);
                default: done = 1'b1;
            endcase
            pc = pc + 1;
        end
        wait_clocks(4 * 10 * BAUD_DIV);
        $display("TB DONE %0d", lines);
        $finish;
    end

    initial begin
        #(2 * 40_000_000);
        $display("TB TIMEOUT %0d", lines);
        $finish;
    end
endmodule
