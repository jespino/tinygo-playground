// Press the button once for on, and once more for off.
package main

import (
	"machine"
	"time"
)

const (
	button = machine.D2
	led    = machine.LED
)

func main() {
	button.Configure(machine.PinConfig{Mode: machine.PinInputPullup})
	led.Configure(machine.PinConfig{Mode: machine.PinOutput})

	on := false
	wasPressed := false
	for {
		pressed := !button.Get()
		if pressed && !wasPressed {
			on = !on
			led.Set(on)
			println("light on:", on)
		}
		wasPressed = pressed

		// Real buttons bounce for a few milliseconds, so don't read too often.
		time.Sleep(20 * time.Millisecond)
	}
}
