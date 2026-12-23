// A rainbow that turns around a ring of NeoPixels.
package main

import (
	"image/color"
	"machine"
	"time"

	"tinygo.org/x/drivers/ws2812"
)

const pixels = 24

// wheel returns a color of the rainbow. The hue goes from 0 to 767.
func wheel(hue int) color.RGBA {
	up := uint8(hue % 256)
	down := 255 - up
	switch hue / 256 {
	case 0:
		return color.RGBA{R: down, G: up}
	case 1:
		return color.RGBA{G: down, B: up}
	default:
		return color.RGBA{R: up, B: down}
	}
}

func main() {
	pin := machine.GP2
	pin.Configure(machine.PinConfig{Mode: machine.PinOutput})
	ring := ws2812.New(pin)

	colors := make([]color.RGBA, pixels)
	for offset := 0; ; offset += 8 {
		for i := range colors {
			colors[i] = wheel((i*768/pixels + offset) % 768)
		}
		ring.WriteColors(colors)
		time.Sleep(30 * time.Millisecond)
	}
}
