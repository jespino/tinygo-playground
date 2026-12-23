// Play music by moving your hand above the distance sensor.
// Select the sensor and move the slider.
package main

import (
	"machine"
	"time"

	"tinygo.org/x/drivers/hcsr04"
	"tinygo.org/x/drivers/tone"
)

// A pentatonic scale, where every combination of notes sounds good.
var scale = []tone.Note{
	tone.C5, tone.D5, tone.E5, tone.G5, tone.A5,
	tone.C6, tone.D6, tone.E6, tone.G6, tone.A6,
}

const noteHeight = 60 // millimeters

func main() {
	sensor := hcsr04.New(machine.D8, machine.D7)
	sensor.Configure()
	speaker, err := tone.New(machine.TCC0, machine.D3)
	if err != nil {
		println("could not set up the buzzer:", err.Error())
		return
	}

	playing := -1
	for {
		note := int(sensor.ReadDistance()) / noteHeight
		if note != playing {
			playing = note
			if note < len(scale) {
				println("note", note+1)
				speaker.SetNote(scale[note])
			} else {
				println("quiet")
				speaker.Stop()
			}
		}
		time.Sleep(30 * time.Millisecond)
	}
}
