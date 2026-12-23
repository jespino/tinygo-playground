// Shake the board for a burst of random colors.
// Shake your phone, or select the board and move a slider quickly.
package main

import (
	"image/color"
	"machine"
	"math/rand"
	"time"

	"tinygo.org/x/drivers/lis3dh"
	"tinygo.org/x/drivers/ws2812"
)

const threshold = 300_000 // µg

func main() {
	machine.I2C1.Configure(machine.I2CConfig{SDA: machine.SDA1_PIN, SCL: machine.SCL1_PIN})
	sensor := lis3dh.New(machine.I2C1)
	sensor.Address = lis3dh.Address1
	sensor.Configure()
	sensor.SetRange(lis3dh.RANGE_4_G)

	pin := machine.NEOPIXELS
	pin.Configure(machine.PinConfig{Mode: machine.PinOutput})
	ring := ws2812.New(pin)

	var colors [10]color.RGBA
	slowX, slowY, slowZ, _ := sensor.ReadAcceleration()
	shakes := 0
	lastShake := time.Now()
	for {
		// A shake is a big difference with the average of the last moments.
		x, y, z, _ := sensor.ReadAcceleration()
		movement := max(x-slowX, slowX-x) + max(y-slowY, slowY-y) + max(z-slowZ, slowZ-z)
		slowX += (x - slowX) / 8
		slowY += (y - slowY) / 8
		slowZ += (z - slowZ) / 8

		if movement > threshold && time.Since(lastShake) > 250*time.Millisecond {
			lastShake = time.Now()
			shakes++
			println("shakes:", shakes)
			for i := range colors {
				colors[i] = color.RGBA{
					R: uint8(rand.Intn(256)),
					G: uint8(rand.Intn(256)),
					B: uint8(rand.Intn(256)),
				}
			}
		}
		ring.WriteColors(colors[:])

		for i, c := range colors {
			colors[i] = color.RGBA{R: c.R - c.R/16, G: c.G - c.G/16, B: c.B - c.B/16}
		}
		time.Sleep(20 * time.Millisecond)
	}
}
