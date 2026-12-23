// Blink an LED, the "hello world" of electronics.
package main

import (
	"machine"
	"time"
)

const led = machine.D13

func main() {
	led.Configure(machine.PinConfig{Mode: machine.PinOutput})
	for {
		led.High()
		println("on")
		time.Sleep(500 * time.Millisecond)

		led.Low()
		println("off")
		time.Sleep(500 * time.Millisecond)
	}
}
