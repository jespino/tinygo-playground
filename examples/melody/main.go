// Play a song on the buzzer. Click on the page if you don't hear anything.
package main

import (
	"machine"
	"time"

	"tinygo.org/x/drivers/tone"
)

const beat = 400 * time.Millisecond

type note struct {
	pitch tone.Note
	beats float32
}

// Ode to Joy, by Ludwig van Beethoven.
var song = []note{
	{tone.E5, 1}, {tone.E5, 1}, {tone.F5, 1}, {tone.G5, 1},
	{tone.G5, 1}, {tone.F5, 1}, {tone.E5, 1}, {tone.D5, 1},
	{tone.C5, 1}, {tone.C5, 1}, {tone.D5, 1}, {tone.E5, 1},
	{tone.E5, 1.5}, {tone.D5, 0.5}, {tone.D5, 2},
	{tone.E5, 1}, {tone.E5, 1}, {tone.F5, 1}, {tone.G5, 1},
	{tone.G5, 1}, {tone.F5, 1}, {tone.E5, 1}, {tone.D5, 1},
	{tone.C5, 1}, {tone.C5, 1}, {tone.D5, 1}, {tone.E5, 1},
	{tone.D5, 1.5}, {tone.C5, 0.5}, {tone.C5, 2},
}

func main() {
	speaker, err := tone.New(machine.PWM7, machine.GP15)
	if err != nil {
		println("could not set up the buzzer:", err.Error())
		return
	}
	for {
		for _, note := range song {
			duration := time.Duration(note.beats * float32(beat))
			speaker.SetNote(note.pitch)
			time.Sleep(duration * 9 / 10)
			speaker.Stop()
			time.Sleep(duration / 10)
		}
		time.Sleep(2 * time.Second)
	}
}
