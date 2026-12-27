.section .board, "ax"
.global embedded_board
embedded_board:
.incbin "build/board.bin"
