// The lights on the lowest side of the board turn on, like a spirit level.
// Tilt your phone, or select the board and move the sliders.
package main

import (
	"image/color"
	"machine"
	"math"
	"time"

	"tinygo.org/x/drivers/lis3dh"
	"tinygo.org/x/drivers/ws2812"
)

// The NeoPixels are placed like the hours on a clock, without 6 and 12.
var hours = [10]float64{1, 2, 3, 4, 5, 7, 8, 9, 10, 11}

func main() {
	machine.I2C1.Configure(machine.I2CConfig{SDA: machine.SDA1_PIN, SCL: machine.SCL1_PIN})
	sensor := lis3dh.New(machine.I2C1)
	sensor.Address = lis3dh.Address1
	sensor.Configure()
	sensor.SetRange(lis3dh.RANGE_2_G)

	pin := machine.NEOPIXELS
	pin.Configure(machine.PinConfig{Mode: machine.PinOutput})
	ring := ws2812.New(pin)

	var colors [len(hours)]color.RGBA
	for {
		// The values are in µg, 1000000 is the gravity of the earth.
		x, y, _, _ := sensor.ReadAcceleration()
		right, down := -float64(x)/1e6, float64(y)/1e6
		level := math.Abs(right) < 0.05 && math.Abs(down) < 0.05

		for i, hour := range hours {
			if level {
				colors[i] = color.RGBA{G: 40}
				continue
			}
			sin, cos := math.Sincos(hour * math.Pi / 6)
			lowness := math.Max(right*sin-down*cos, 0)
			colors[i] = color.RGBA{R: uint8(math.Min(lowness*400, 255)), B: 10}
		}
		ring.WriteColors(colors[:])
		time.Sleep(30 * time.Millisecond)
	}
}
