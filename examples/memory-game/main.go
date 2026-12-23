// Repeat the lights in the same order. Every round adds one more light.
// Use the buttons, or the keys 1 to 4.
package main

import (
	"machine"
	"math/rand"
	"time"

	"tinygo.org/x/drivers/tone"
)

var (
	leds    = [4]machine.Pin{machine.GP8, machine.GP10, machine.GP12, machine.GP14}
	buttons = [4]machine.Pin{machine.GP22, machine.GP21, machine.GP19, machine.GP18}
	notes   = [4]tone.Note{tone.C5, tone.E5, tone.G5, tone.C6}

	speaker tone.Speaker
)

func show(i int, duration time.Duration) {
	leds[i].High()
	speaker.SetNote(notes[i])
	time.Sleep(duration)
	leds[i].Low()
	speaker.Stop()
}

func waitForButton() int {
	for {
		for i, button := range buttons {
			if button.Get() {
				continue
			}
			leds[i].High()
			speaker.SetNote(notes[i])
			for !button.Get() {
				time.Sleep(10 * time.Millisecond)
			}
			leds[i].Low()
			speaker.Stop()
			return i
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func main() {
	for i := range leds {
		leds[i].Configure(machine.PinConfig{Mode: machine.PinOutput})
		buttons[i].Configure(machine.PinConfig{Mode: machine.PinInputPullup})
	}
	var err error
	speaker, err = tone.New(machine.PWM1, machine.GP2)
	if err != nil {
		println("could not set up the buzzer:", err.Error())
		return
	}

	for {
		var sequence []int
		for correct := true; correct; {
			time.Sleep(800 * time.Millisecond)
			sequence = append(sequence, rand.Intn(len(leds)))
			println("round", len(sequence))
			for _, i := range sequence {
				show(i, 350*time.Millisecond)
				time.Sleep(120 * time.Millisecond)
			}
			for _, i := range sequence {
				if waitForButton() != i {
					correct = false
					break
				}
			}
		}

		println("wrong! you remembered", len(sequence)-1)
		for i := 3; i >= 0; i-- {
			show(i, 150*time.Millisecond)
		}
		time.Sleep(time.Second)
	}
}
