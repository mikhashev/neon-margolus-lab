// Step 0 of hardware/board-run-request.md: every byte received on uart_rx is sent back on uart_tx,
// to show that receive over the board's USB bridge works before any engine depends on it. A queue of
// DEPTH bytes sits between the two, so bytes sent back to back by a PC whose clock runs a little
// faster than the board's transmitter are not lost. `overflow` (not on a pin) counts bytes dropped
// because the queue was full; the testbench reads it.
module nml_board_loopback #(
    parameter integer BAUD_DIV = 234,                  // clocks per bit: 27 MHz / 234 = 115385 baud
    parameter integer DEPTH = 16                       // queue length, a power of two
) (
    input  wire clk,
    input  wire uart_rx,
    output wire uart_tx
);
    wire [7:0] rx_data;
    wire       rx_valid;
    wire       rx_frame_error;
    uart_rx #(.BAUD_DIV(BAUD_DIV)) receiver (
        .clk(clk), .rx(uart_rx), .data(rx_data), .valid(rx_valid), .frame_error(rx_frame_error)
    );

    localparam integer AW = $clog2(DEPTH);
    reg [7:0]    queue [0:DEPTH-1];
    reg [AW-1:0] head = {AW{1'b0}};                    // next byte to send
    reg [AW-1:0] tail = {AW{1'b0}};                    // next free place
    reg [AW:0]   fill = {(AW+1){1'b0}};
    reg [15:0] overflow = 16'd0;

    wire tx_busy;
    reg  tx_start = 1'b0;
    reg  [7:0] tx_data = 8'd0;
    uart_tx #(.BAUD_DIV(BAUD_DIV)) transmitter (
        .clk(clk), .start(tx_start), .data(tx_data), .busy(tx_busy), .tx(uart_tx)
    );

    wire take = !tx_busy && !tx_start && fill != 0;
    wire put = rx_valid && (fill != DEPTH || take);

    always @(posedge clk) begin
        tx_start <= 1'b0;
        if (take) begin
            tx_data <= queue[head];
            tx_start <= 1'b1;
            head <= head + 1;
        end
        if (put) begin
            queue[tail] <= rx_data;
            tail <= tail + 1;
        end else if (rx_valid) overflow <= overflow + 1;
        fill <= fill + (put ? 1'b1 : 1'b0) - (take ? 1'b1 : 1'b0);
    end
endmodule
