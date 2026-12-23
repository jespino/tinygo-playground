// Beeps faster when something comes closer, like the sensor in a car.
// Select the distance sensor and move the slider.
package main

import (
	"image/color"
	"machine"
	"time"

	"tinygo.org/x/drivers/hcsr04"
	"tinygo.org/x/drivers/tone"
	"tinygo.org/x/drivers/ws2812"
)

const (
	far    = 1500 // millimeters
	near   = 150
	pixels = 8
)

func main() {
	sensor := hcsr04.New(machine.GP27, machine.GP26)
	sensor.Configure()
	speaker, err := tone.New(machine.PWM7, machine.GP15)
	if err != nil {
		println("could not set up the buzzer:", err.Error())
		return
	}
	pin := machine.GP2
	pin.Configure(machine.PinConfig{Mode: machine.PinOutput})
	stick := ws2812.New(pin)

	lastBeep := time.Now()
	for {
		distance := int(sensor.ReadDistance())
		if distance == 0 {
			distance = far // nothing in range
		}
		distance = min(max(distance, near), far)

		// Show how close it is, from green to red.
		level := pixels * (far - distance) / (far - near)
		var colors [pixels]color.RGBA
		for i := 0; i < level; i++ {
			colors[i] = color.RGBA{R: uint8(i * 36), G: uint8(255 - i*36)}
		}
		stick.WriteColors(colors[:])

		// Use a continuous sound when it is really close.
		pause := time.Duration(distance-near) * time.Millisecond / 2
		if distance == near {
			speaker.SetNote(tone.A6)
		} else if distance < far && time.Since(lastBeep) > pause+60*time.Millisecond {
			speaker.SetNote(tone.A6)
			time.Sleep(60 * time.Millisecond)
			speaker.Stop()
			lastBeep = time.Now()
		} else if distance == far {
			speaker.Stop()
		}
		time.Sleep(20 * time.Millisecond)
	}
}
