// Testbench for nml_board_loopback and its receiver uart_rx (hardware/board-run-request.md,
// sections 0 and 5): drives bytes on uart_rx at SEND_DIV clocks a bit while the board runs at
// BAUD_DIV, decodes uart_tx with a sampler of its own, and checks that every good byte comes back,
// in order, and nothing else. Cases: bytes back to back with no idle time, bytes with gaps, a glitch
// shorter than half a bit (no byte), a byte with a low stop bit (dropped) followed by a good one.
// Bytes come from a 16-bit LFSR, so both simulators see the same ones. Prints "RTL PASS <bytes>".
`timescale 1ns / 1ps
module tb_board_loopback;
    parameter integer BAUD_DIV = 32;
    parameter integer SEND_DIV = 32;                   // the PC's bit time; differs to model clock error

    reg  clk = 1'b0;
    reg  rx = 1'b1;
    wire tx;
    always #1 clk = ~clk;

    nml_board_loopback #(.BAUD_DIV(BAUD_DIV)) dut (.clk(clk), .uart_rx(rx), .uart_tx(tx));

    reg [7:0] expected [0:255];
    reg [7:0] got [0:255];
    integer n_expected = 0;
    integer n_got = 0;
    integer i, k;
    integer failures = 0;
    reg [15:0] lfsr = 16'hACE1;

    task automatic wait_clocks(input integer n);
        integer c;
        begin
            for (c = 0; c < n; c = c + 1) @(posedge clk);
        end
    endtask

    task send_byte(input [7:0] b, input stop_high);
        integer j;
        begin
            rx = 1'b0;
            wait_clocks(SEND_DIV);
            for (j = 0; j < 8; j = j + 1) begin
                rx = b[j];
                wait_clocks(SEND_DIV);
            end
            rx = stop_high;
            wait_clocks(SEND_DIV);
            rx = 1'b1;
        end
    endtask

    task next_lfsr;
        begin
            lfsr = {lfsr[14:0], lfsr[15] ^ lfsr[13] ^ lfsr[12] ^ lfsr[10]};
        end
    endtask

    task send_good(input [7:0] b);
        begin
            send_byte(b, 1'b1);
            expected[n_expected] = b;
            n_expected = n_expected + 1;
        end
    endtask

    // The PC's receiver: on a falling edge of tx, sample the 8 data bits at their middles.
    integer s;
    reg [7:0] rxb;
    initial begin
        forever begin
            @(negedge tx);
            wait_clocks(BAUD_DIV + BAUD_DIV / 2);
            for (s = 0; s < 8; s = s + 1) begin
                rxb[s] = tx;
                if (s < 7) wait_clocks(BAUD_DIV);
            end
            got[n_got] = rxb;
            n_got = n_got + 1;
            wait_clocks(BAUD_DIV);                     // into the stop bit, past the last data bit
        end
    end

    initial begin
        wait_clocks(10 * BAUD_DIV);

        // 1. 64 bytes back to back: the stop bit of one is followed at once by the next start bit.
        for (i = 0; i < 64; i = i + 1) begin
            next_lfsr;
            send_good(lfsr[7:0]);
        end
        wait_clocks(20 * BAUD_DIV);

        // 2. 16 bytes with gaps of three bit times.
        for (i = 0; i < 16; i = i + 1) begin
            next_lfsr;
            send_good(lfsr[7:0]);
            wait_clocks(3 * SEND_DIV);
        end

        // 3. A glitch a quarter of a bit long: no byte.
        rx = 1'b0;
        wait_clocks(BAUD_DIV / 4);
        rx = 1'b1;
        wait_clocks(20 * BAUD_DIV);

        // 4. A byte with a low stop bit is dropped; the good byte after it comes back.
        send_byte(8'h5A, 1'b0);
        wait_clocks(2 * SEND_DIV);
        send_good(8'hA5);

        wait_clocks(40 * BAUD_DIV);
        if (n_got != n_expected) begin
            failures = failures + 1;
            $display("RTL FAIL: %0d bytes came back, expected %0d (dropped by a full queue: %0d)", n_got,
                     n_expected, dut.overflow);
        end
        k = (n_got < n_expected) ? n_got : n_expected;
        for (i = 0; i < k; i = i + 1) begin
            if (got[i] !== expected[i]) begin
                failures = failures + 1;
                $display("RTL FAIL: byte %0d came back %h, expected %h", i, got[i], expected[i]);
            end
        end
        if (failures == 0) $display("RTL PASS %0d", n_expected);
        else $display("RTL FAIL %0d mismatches", failures);
        $finish;
    end

    initial begin
        #(2 * 20_000_000);
        $display("RTL FAIL: did not finish");
        $finish;
    end
endmodule
