// Press the button to count, and read the number in binary.
// The LED on the right is worth 1, the others 2, 4 and 8.
package main

import (
	"machine"
	"time"
)

const button = machine.D12

var bits = []machine.Pin{machine.D2, machine.D3, machine.D4, machine.D5}

func main() {
	button.Configure(machine.PinConfig{Mode: machine.PinInputPullup})
	for _, led := range bits {
		led.Configure(machine.PinConfig{Mode: machine.PinOutput})
	}

	number := uint8(0)
	for {
		for button.Get() {
			time.Sleep(10 * time.Millisecond)
		}
		number = (number + 1) % 16
		println("number:", number)
		for i, led := range bits {
			led.Set(number>>i&1 != 0)
		}
		for !button.Get() {
			time.Sleep(10 * time.Millisecond)
		}
	}
}
