// Press the button to turn on the LED.
package main

import (
	"machine"
	"time"
)

const (
	button = machine.GP2
	led    = machine.GP15
)

func main() {
	// The pull-up makes the pin high while the button is released.
	button.Configure(machine.PinConfig{Mode: machine.PinInputPullup})
	led.Configure(machine.PinConfig{Mode: machine.PinOutput})

	for {
		pressed := !button.Get()
		led.Set(pressed)
		time.Sleep(10 * time.Millisecond)
	}
}
