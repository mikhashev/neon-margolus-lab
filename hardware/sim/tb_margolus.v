// Testbench for margolus_torus (ADR-004 D4): steps forward N times and back N times from a state,
// comparing every step with the states src/core/referenceEngine.ts produced. Plain Verilog-2001,
// run by Icarus Verilog and by Verilator --binary from the same file.
//
// Files (hex, one value per line), written by tests/rtl-engine.test.ts:
//   RULES  : rule, inverse rule (64-bit, nibble i = table[i])
//   STATES : state 0 (the start) .. state N, each W*H bits, cell (x, y) = bit y*W + x
// Prints "RTL PASS <steps>" or "RTL FAIL ..." and finishes.
`timescale 1ns / 1ps
module tb_margolus;
    parameter integer W = 64;
    parameter integer H = 64;
    parameter integer N = 32;
    parameter integer P0 = 0;           // phase of state 0
    parameter RULES = "rules.hex";
    parameter STATES = "states.hex";

    reg  [63:0]    rules [0:1];
    reg  [W*H-1:0] states [0:N];

    reg            clk = 1'b0;
    reg            load = 1'b0;
    reg            step = 1'b0;
    reg            backward = 1'b0;
    reg  [W*H-1:0] load_cells = {W*H{1'b0}};
    reg            load_phase = 1'b0;
    wire [W*H-1:0] cells;
    wire           phase;

    margolus_torus #(.W(W), .H(H)) dut (
        .clk(clk), .rule(rules[0]), .inv_rule(rules[1]),
        .load(load), .load_cells(load_cells), .load_phase(load_phase),
        .step(step), .backward(backward), .cells(cells), .phase(phase)
    );

    integer k;
    integer failures = 0;

    task tick;
        begin
            #1 clk = 1'b1;
            #1 clk = 1'b0;
        end
    endtask

    task expect_state(input integer index, input integer expected_phase, input integer at_step);
        begin
            if (cells !== states[index] || phase !== expected_phase[0]) begin
                failures = failures + 1;
                $display("RTL FAIL at step %0d: expected state %0d phase %0d, got phase %0d", at_step, index,
                         expected_phase, phase);
            end
        end
    endtask

    initial begin
        $readmemh(RULES, rules);
        $readmemh(STATES, states);

        load_cells = states[0];
        load_phase = P0[0];
        load = 1'b1;
        tick;
        load = 1'b0;
        expect_state(0, P0, 0);

        step = 1'b1;
        backward = 1'b0;
        for (k = 1; k <= N; k = k + 1) begin
            tick;
            expect_state(k, P0 + k, k);
        end

        backward = 1'b1;
        for (k = N - 1; k >= 0; k = k - 1) begin
            tick;
            expect_state(k, P0 + k, 2 * N - k);
        end
        step = 1'b0;

        if (failures == 0) $display("RTL PASS %0d", 2 * N);
        else $display("RTL FAIL %0d mismatches", failures);
        $finish;
    end
endmodule
