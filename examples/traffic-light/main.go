// A traffic light that goes through a fixed list of steps.
package main

import (
	"machine"
	"time"
)

const (
	red    = machine.D10
	yellow = machine.D9
	green  = machine.D8
)

type step struct {
	name               string
	red, yellow, green bool
	duration           time.Duration
}

var steps = []step{
	{"stop", true, false, false, 3 * time.Second},
	{"get ready", true, true, false, 1 * time.Second},
	{"go", false, false, true, 3 * time.Second},
	{"slow down", false, true, false, 1 * time.Second},
}

func main() {
	for _, led := range []machine.Pin{red, yellow, green} {
		led.Configure(machine.PinConfig{Mode: machine.PinOutput})
	}
	for {
		for _, step := range steps {
			println(step.name)
			red.Set(step.red)
			yellow.Set(step.yellow)
			green.Set(step.green)
			time.Sleep(step.duration)
		}
	}
}
