// Switch on the heat lamp when it gets too cold.
// Select the thermistor and move the slider.
package main

import (
	"machine"
	"time"

	"tinygo.org/x/drivers/thermistor"
)

const (
	relay = machine.D2

	// Two limits, so that the relay doesn't switch all the time.
	tooCold = 19_000 // 19.000°C
	tooWarm = 21_000
)

func main() {
	machine.InitADC()
	sensor := thermistor.New(machine.A0)
	sensor.Configure()
	relay.Configure(machine.PinConfig{Mode: machine.PinOutput})

	heating := false
	for {
		temperature, err := sensor.ReadTemperature()
		if err != nil {
			println("could not read the temperature:", err.Error())
		}
		if temperature < tooCold {
			heating = true
		} else if temperature > tooWarm {
			heating = false
		}
		relay.Set(heating)
		println(temperature/1000, "°C, heating:", heating)
		time.Sleep(500 * time.Millisecond)
	}
}
