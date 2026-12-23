// A red light that moves from side to side and leaves a trail.
package main

import (
	"image/color"
	"machine"
	"time"

	"tinygo.org/x/drivers/ws2812"
)

const pixels = 8

func main() {
	pin := machine.D12
	pin.Configure(machine.PinConfig{Mode: machine.PinOutput})
	stick := ws2812.New(pin)

	colors := make([]color.RGBA, pixels)
	position, direction := 0, 1
	for {
		// Every pixel fades out slowly, that makes the trail.
		for i := range colors {
			colors[i].R = uint8(int(colors[i].R) * 5 / 10)
		}
		colors[position].R = 255
		stick.WriteColors(colors)

		position += direction
		if position == 0 || position == pixels-1 {
			direction = -direction
		}
		time.Sleep(80 * time.Millisecond)
	}
}
