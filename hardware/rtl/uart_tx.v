// 8N1 UART transmitter, the same as the one inside nml_board_scan.v: `start` with `busy` low sends
// `data`, least significant bit first, between a low start bit and a high stop bit.
module uart_tx #(
    parameter integer BAUD_DIV = 234                   // clocks per bit: 27 MHz / 234 = 115385 baud
) (
    input  wire       clk,
    input  wire       start,
    input  wire [7:0] data,
    output wire       busy,
    output wire       tx
);
    reg [9:0]  shreg = 10'h3ff;
    reg [3:0]  bits = 4'd0;
    reg [15:0] bcnt = 16'd0;
    assign busy = (bits != 0);
    assign tx = shreg[0];

    always @(posedge clk) begin
        if (start && bits == 0) begin
            shreg <= {1'b1, data, 1'b0};
            bits <= 4'd10;
            bcnt <= 16'd0;
        end else if (bits != 0) begin
            if (bcnt == BAUD_DIV - 1) begin
                bcnt <= 16'd0;
                shreg <= {1'b1, shreg[9:1]};
                bits <= bits - 1;
            end else bcnt <= bcnt + 1;
        end
    end
endmodule
