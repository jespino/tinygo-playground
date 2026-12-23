//go:build !baremetal && digispark

// Simulator support for the ATtiny85.

package machine

const (
	PB0 Pin = iota
	PB1
	PB2
	PB3
	PB4
	PB5
)

var Timer0 = &timerType{
	instance:   0,
	frequency:  16e6,
	bits:       8,
	prescalers: []int{1, 8, 64, 256, 1024},
	channelPins: [][]Pin{
		{PB0}, // channel A (0)
		{PB1}, // channel B (1)
	},
}

var Timer1 = &timerType{
	instance:   1,
	frequency:  16e6,
	bits:       8,
	prescalers: []int{1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384},
	channelPins: [][]Pin{
		{PB1}, // channel A (0)
		{PB4}, // channel B (1)
	},
}
