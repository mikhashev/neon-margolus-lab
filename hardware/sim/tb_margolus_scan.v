// Testbench for margolus_scan (ADR-004 D4): loads a state through the row port, steps forward N
// times and back N times, and after every step reads every row back and compares the lattice and
// the phase with the states src/core/referenceEngine.ts produced. The first step starts in the same
// clock as a set_phase back to the phase of state 0, after the phase was set to the other one.
// Plain Verilog-2001, run by Icarus Verilog and by Verilator --binary from the same file; the files
// are those of tb_margolus.v.
//
//   RULES  : rule, inverse rule (64-bit, nibble i = table[i])
//   STATES : state 0 (the start) .. state N, each W*H bits, cell (x, y) = bit y*W + x
// Prints "RTL PASS <steps>" or "RTL FAIL ..." and finishes.
`timescale 1ns / 1ps
module tb_margolus_scan;
    parameter integer W = 64;
    parameter integer H = 64;
    parameter integer N = 32;
    parameter integer P0 = 0;           // phase of state 0
    parameter RULES = "rules.hex";
    parameter STATES = "states.hex";
    localparam integer YW = $clog2(H);

    reg  [63:0]    rules [0:1];
    reg  [W*H-1:0] states [0:N];

    reg            clk = 1'b0;
    reg            start = 1'b0;
    reg            backward = 1'b0;
    reg            set_phase = 1'b0;
    reg            new_phase = 1'b0;
    reg            row_we = 1'b0;
    reg  [YW-1:0]  row_addr = {YW{1'b0}};
    reg  [W-1:0]   row_wdata = {W{1'b0}};
    wire [W-1:0]   row_rdata;
    wire           busy;
    wire           phase;

    margolus_scan #(.W(W), .H(H)) dut (
        .clk(clk), .rule(rules[0]), .inv_rule(rules[1]),
        .start(start), .backward(backward), .busy(busy),
        .set_phase(set_phase), .new_phase(new_phase), .phase(phase),
        .row_we(row_we), .row_addr(row_addr), .row_wdata(row_wdata), .row_rdata(row_rdata)
    );

    integer k, y, clocks;
    integer failures = 0;
    reg [W*H-1:0] got;

    task tick;
        begin
            #1 clk = 1'b1;
            #1 clk = 1'b0;
        end
    endtask

    task read_lattice;
        begin
            for (y = 0; y < H; y = y + 1) begin
                row_addr = y;
                tick;
                got[y*W +: W] = row_rdata;
            end
        end
    endtask

    task one_step(input back);
        begin
            backward = back;
            start = 1'b1;
            tick;
            start = 1'b0;
            clocks = 1;
            // Bounded, so an engine whose busy never drops fails instead of hanging the simulator.
            while (busy && clocks <= H / 2 + 2) begin
                tick;
                clocks = clocks + 1;
            end
            if (busy) begin
                $display("RTL FAIL: a step did not finish within %0d clocks", clocks);
                $finish;
            end
            if (clocks != H / 2 + 2) begin
                failures = failures + 1;
                $display("RTL FAIL: a step took %0d clocks, expected %0d", clocks, H / 2 + 2);
            end
        end
    endtask

    task expect_state(input integer index, input integer expected_phase, input integer at_step);
        begin
            read_lattice;
            if (got !== states[index] || phase !== expected_phase[0]) begin
                failures = failures + 1;
                $display("RTL FAIL at step %0d: expected state %0d phase %0d, got phase %0d", at_step, index,
                         expected_phase, phase);
            end
        end
    endtask

    initial begin
        $readmemh(RULES, rules);
        $readmemh(STATES, states);

        row_we = 1'b1;
        for (y = 0; y < H; y = y + 1) begin
            row_addr = y;
            row_wdata = states[0][y*W +: W];
            tick;
        end
        row_we = 1'b0;
        new_phase = P0[0];
        set_phase = 1'b1;
        tick;
        set_phase = 1'b0;
        expect_state(0, P0, 0);

        // set_phase and start in one clock: the step runs from the phase set_phase writes.
        new_phase = ~P0[0];
        set_phase = 1'b1;
        tick;
        new_phase = P0[0];
        one_step(1'b0);
        set_phase = 1'b0;
        expect_state(1, P0 + 1, 1);

        for (k = 2; k <= N; k = k + 1) begin
            one_step(1'b0);
            expect_state(k, P0 + k, k);
        end
        for (k = N - 1; k >= 0; k = k - 1) begin
            one_step(1'b1);
            expect_state(k, P0 + k, 2 * N - k);
        end

        if (failures == 0) $display("RTL PASS %0d", 2 * N);
        else $display("RTL FAIL %0d mismatches", failures);
        $finish;
    end
endmodule
