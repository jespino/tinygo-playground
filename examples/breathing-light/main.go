// Fade an LED in and out by changing how long it is on in each PWM cycle.
package main

import (
	"machine"
	"time"
)

const led = machine.GP15

func main() {
	// GP15 is connected to PWM7.
	pwm := machine.PWM7
	pwm.Configure(machine.PWMConfig{})
	channel, err := pwm.Channel(led)
	if err != nil {
		println("no PWM on this pin:", err.Error())
		return
	}

	const steps = 50
	for {
		for i := -steps; i < steps; i++ {
			level := steps - max(i, -i)
			// Eyes are more sensitive to small changes in the dark.
			duty := uint64(pwm.Top()) * uint64(level*level) / (steps * steps)
			pwm.Set(channel, uint32(duty))
			time.Sleep(20 * time.Millisecond)
		}
	}
}
