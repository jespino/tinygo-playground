// A NeoPixel that flickers like a candle.
package main

import (
	"machine"
	"time"

	"tinygo.org/x/drivers/ws2812"
)

// A tiny random number generator, small enough for the ATtiny85.
// See https://en.wikipedia.org/wiki/Xorshift
var state uint16 = 1

func random() uint16 {
	state ^= state << 7
	state ^= state >> 9
	state ^= state << 8
	return state
}

func main() {
	pin := machine.P0
	pin.Configure(machine.PinConfig{Mode: machine.PinOutput})
	pixel := ws2812.New(pin)

	brightness := 200
	for {
		// Move slowly to a random brightness, with sometimes a gust of wind.
		target := 150 + int(random()%106)
		if random()%16 == 0 {
			target = 50
		}
		for i := 0; i < 5; i++ {
			brightness += (target - brightness) / 3
			red := byte(brightness)
			green := byte(brightness * 2 / 5)
			blue := byte(brightness / 20)
			pixel.Write([]byte{green, red, blue})
			time.Sleep(20 * time.Millisecond)
		}
	}
}
