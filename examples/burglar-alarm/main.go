// Sound the alarm when somebody moves. Click on the motion sensor to move,
// and press the button to turn the alarm on or off.
package main

import (
	"machine"
	"time"

	"tinygo.org/x/drivers/tone"
)

const (
	motion = machine.GP27
	button = machine.GP2
	led    = machine.GP9
)

type state int

const (
	disarmed state = iota
	armed
	alarm
)

func main() {
	motion.Configure(machine.PinConfig{Mode: machine.PinInput})
	button.Configure(machine.PinConfig{Mode: machine.PinInputPullup})
	led.Configure(machine.PinConfig{Mode: machine.PinOutput})
	siren, err := tone.New(machine.PWM7, machine.GP15)
	if err != nil {
		println("could not set up the buzzer:", err.Error())
		return
	}

	current := armed
	println("the alarm is on")
	wasPressed := false
	for tick := 0; ; tick++ {
		pressed := !button.Get()
		if pressed && !wasPressed {
			if current == disarmed {
				current = armed
				println("the alarm is on")
			} else {
				current = disarmed
				println("the alarm is off")
			}
		}
		wasPressed = pressed

		switch current {
		case disarmed:
			led.Low()
			siren.Stop()
		case armed:
			led.Set(tick%40 == 0) // a short blink, to show that it works
			if motion.Get() {
				println("somebody is moving!")
				current = alarm
			}
		case alarm:
			led.Set(tick/4%2 == 0)
			if tick/10%2 == 0 {
				siren.SetNote(tone.A6)
			} else {
				siren.SetNote(tone.E6)
			}
		}
		time.Sleep(25 * time.Millisecond)
	}
}
