// Turn the knob to light up more LEDs.
package main

import (
	"machine"
	"time"
)

var leds = []machine.Pin{machine.D2, machine.D3, machine.D4, machine.D5, machine.D6}

func main() {
	machine.InitADC()
	knob := machine.ADC{Pin: machine.ADC0}
	knob.Configure(machine.ADCConfig{})
	for _, led := range leds {
		led.Configure(machine.PinConfig{Mode: machine.PinOutput})
	}

	for {
		// The value is between 0 and 65535.
		value := int(knob.Get()>>4) * (len(leds) + 1) >> 12
		for i, led := range leds {
			led.Set(i < value)
		}
		time.Sleep(20 * time.Millisecond)
	}
}
