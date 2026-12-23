// The servo follows the position of the knob.
package main

import (
	"machine"
	"time"

	"tinygo.org/x/drivers/servo"
)

func main() {
	machine.InitADC()
	knob := machine.ADC{Pin: machine.GP26}
	knob.Configure(machine.ADCConfig{})

	arm, err := servo.New(machine.PWM7, machine.GP15)
	if err != nil {
		println("could not set up the servo:", err.Error())
		return
	}

	for {
		// A pulse of 1000µs is all the way to one side, 2000µs to the other.
		pulse := 1000 + int(knob.Get())*1000/65535
		arm.SetMicroseconds(int16(pulse))
		time.Sleep(20 * time.Millisecond)
	}
}
