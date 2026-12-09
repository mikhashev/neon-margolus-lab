// Margolus partition engine on a W x H torus, one whole step per clock (ADR-004).
//
// Cell (x, y) is bit y*W + x of `cells`. On partition phase p the 2x2 blocks start at
// (bx + p, by + p) for even bx, by, wrapping across the torus, exactly as
// src/core/referenceEngine.ts. Inside a block
//     a b
//     c d
// the block code is a + 2b + 4c + 8d, and the rule maps it through nibble `code` of `rule`
// (bits 4*code+3 .. 4*code).
//
// `phase` is the partition the next forward step uses (MargolusEngine.nextPhase). A forward step
// applies `rule` on `phase` and toggles it; a backward step toggles it first and applies `inv_rule`
// on the new value, the inverse of the forward step for a reversible rule.
module margolus_torus #(
    parameter integer W = 64,
    parameter integer H = 64
) (
    input  wire             clk,
    input  wire [63:0]      rule,
    input  wire [63:0]      inv_rule,
    input  wire             load,        // takes load_cells and load_phase on this edge
    input  wire [W*H-1:0]   load_cells,
    input  wire             load_phase,
    input  wire             step,        // one step on this edge (ignored while load is high)
    input  wire             backward,
    output reg  [W*H-1:0]   cells,
    output reg              phase
);
    // The partition this step uses and the table it applies.
    wire        use_phase = backward ? ~phase : phase;
    wire [63:0] table_now = backward ? inv_rule : rule;

    // Both partitions are computed in parallel; the step takes the one for use_phase.
    wire [W*H-1:0] next0;
    wire [W*H-1:0] next1;

    genvar bx, by;
    generate
        for (by = 0; by < H; by = by + 2) begin : rows
            for (bx = 0; bx < W; bx = bx + 2) begin : blocks
                // Phase 0: the block at (bx, by); phase 1: shifted by one cell, wrapping.
                localparam integer A0 = by * W + bx;
                localparam integer B0 = by * W + bx + 1;
                localparam integer C0 = (by + 1) * W + bx;
                localparam integer D0 = (by + 1) * W + bx + 1;
                localparam integer X0 = (bx + 1) % W;
                localparam integer X1 = (bx + 2) % W;
                localparam integer Y0 = (by + 1) % H;
                localparam integer Y1 = (by + 2) % H;
                localparam integer A1 = Y0 * W + X0;
                localparam integer B1 = Y0 * W + X1;
                localparam integer C1 = Y1 * W + X0;
                localparam integer D1 = Y1 * W + X1;

                wire [3:0] code0 = {cells[D0], cells[C0], cells[B0], cells[A0]};
                wire [3:0] code1 = {cells[D1], cells[C1], cells[B1], cells[A1]};
                wire [3:0] out0  = table_now[code0 * 4 +: 4];
                wire [3:0] out1  = table_now[code1 * 4 +: 4];

                assign next0[A0] = out0[0];
                assign next0[B0] = out0[1];
                assign next0[C0] = out0[2];
                assign next0[D0] = out0[3];
                assign next1[A1] = out1[0];
                assign next1[B1] = out1[1];
                assign next1[C1] = out1[2];
                assign next1[D1] = out1[3];
            end
        end
    endgenerate

    always @(posedge clk) begin
        if (load) begin
            cells <= load_cells;
            phase <= load_phase;
        end else if (step) begin
            cells <= use_phase ? next1 : next0;
            phase <= ~phase;
        end
    end
endmodule
