// The darker the room, the brighter the light.
// Select the light sensor and move the slider.
package main

import (
	"machine"
	"time"
)

func main() {
	machine.InitADC()
	sensor := machine.ADC{Pin: machine.P2}
	sensor.Configure(machine.ADCConfig{})

	pwm := machine.Timer0
	pwm.Configure(machine.PWMConfig{})
	lamp, err := pwm.Channel(machine.P0)
	if err != nil {
		println("no PWM on this pin")
		return
	}

	// Off in a room with the lights on, at full brightness in the dark.
	const bright, dark = 45000, 10000
	for {
		light := uint32(sensor.Get())
		light = min(max(light, dark), bright)
		pwm.Set(lamp, pwm.Top()*(bright-light)/(bright-dark))
		time.Sleep(50 * time.Millisecond)
	}
}
