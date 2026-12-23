// Drive a car with two motors. Drag the joystick to move and turn.
package main

import (
	"machine"
	"time"
)

type pwmGroup interface {
	Configure(machine.PWMConfig) error
	Channel(machine.Pin) (uint8, error)
	Top() uint32
	Set(channel uint8, value uint32)
}

type motor struct {
	pwm               pwmGroup
	forward, backward uint8
}

func newMotor(pwm pwmGroup, forward, backward machine.Pin) motor {
	pwm.Configure(machine.PWMConfig{})
	a, errA := pwm.Channel(forward)
	b, errB := pwm.Channel(backward)
	if errA != nil || errB != nil {
		println("the motor is connected to the wrong pins")
	}
	return motor{pwm, a, b}
}

// run sets the speed, from -100 to 100.
func (m motor) run(speed int) {
	speed = min(max(speed, -100), 100)
	m.pwm.Set(m.forward, m.pwm.Top()*uint32(max(speed, 0))/100)
	m.pwm.Set(m.backward, m.pwm.Top()*uint32(max(-speed, 0))/100)
}

// readAxis returns the position of the joystick, from -100 to 100.
func readAxis(adc machine.ADC) int {
	position := (int(adc.Get()) - 32768) * 100 / 32768
	if position > -8 && position < 8 {
		return 0 // the center of a joystick is never exact
	}
	return position
}

func main() {
	machine.InitADC()
	x := machine.ADC{Pin: machine.GP26}
	y := machine.ADC{Pin: machine.GP27}
	x.Configure(machine.ADCConfig{})
	y.Configure(machine.ADCConfig{})

	left := newMotor(machine.PWM5, machine.GP10, machine.GP11)
	right := newMotor(machine.PWM6, machine.GP12, machine.GP13)

	for {
		// To turn, one side needs to be faster than the other.
		speed, turn := readAxis(y), readAxis(x)
		left.run(speed + turn)
		right.run(speed - turn)
		time.Sleep(20 * time.Millisecond)
	}
}
