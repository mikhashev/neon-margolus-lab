// 8N1 UART receiver (hardware/board-run-request.md, section 1). The line idles high. A start bit is
// taken only if the line is still low half a bit after it fell, so a glitch shorter than half a bit
// is ignored; each data bit, least significant first, is sampled at its middle, and the stop bit at
// its middle too. A byte whose stop bit is low is dropped with a one-clock `frame_error`, and the
// receiver then waits for the line to go high before it looks for the next start bit. The receiver
// re-arms at the middle of the stop bit, so bytes that follow each other with no idle time between
// them are all received.
module uart_rx #(
    parameter integer BAUD_DIV = 234                   // clocks per bit: 27 MHz / 234 = 115385 baud
) (
    input  wire       clk,
    input  wire       rx,
    output reg  [7:0] data = 8'd0,
    output reg        valid = 1'b0,                     // one clock, with data
    output reg        frame_error = 1'b0                // one clock, for a byte dropped
);
    localparam [2:0] S_IDLE = 3'd0, S_START = 3'd1, S_DATA = 3'd2, S_STOP = 3'd3, S_WAIT_HIGH = 3'd4;

    // Two flip-flops bring the asynchronous line into the clock domain.
    reg rx_meta = 1'b1;
    reg rx_s = 1'b1;
    always @(posedge clk) begin
        rx_meta <= rx;
        rx_s <= rx_meta;
    end

    reg [2:0]  state = S_IDLE;
    reg [15:0] count = 16'd0;
    reg [2:0]  bit_index = 3'd0;
    reg [7:0]  shift = 8'd0;

    always @(posedge clk) begin
        valid <= 1'b0;
        frame_error <= 1'b0;
        case (state)
            S_IDLE: begin
                count <= 16'd0;
                if (!rx_s) state <= S_START;
            end
            S_START: begin
                if (count == BAUD_DIV / 2 - 1) begin
                    count <= 16'd0;
                    bit_index <= 3'd0;
                    state <= rx_s ? S_IDLE : S_DATA;     // high again at mid-bit: a glitch
                end else count <= count + 1;
            end
            S_DATA: begin
                if (count == BAUD_DIV - 1) begin
                    count <= 16'd0;
                    shift <= {rx_s, shift[7:1]};
                    if (bit_index == 3'd7) state <= S_STOP;
                    else bit_index <= bit_index + 1;
                end else count <= count + 1;
            end
            S_STOP: begin
                if (count == BAUD_DIV - 1) begin
                    count <= 16'd0;
                    if (rx_s) begin
                        data <= shift;
                        valid <= 1'b1;
                        state <= S_IDLE;
                    end else begin
                        frame_error <= 1'b1;
                        state <= S_WAIT_HIGH;
                    end
                end else count <= count + 1;
            end
            S_WAIT_HIGH: if (rx_s) state <= S_IDLE;
            default: state <= S_IDLE;
        endcase
    end
endmodule
