// Draw a graph of the light in the terminal.
// Select the light sensor and move the slider.
package main

import (
	"machine"
	"strings"
	"time"
)

const width = 40

func main() {
	machine.InitADC()
	sensor := machine.ADC{Pin: machine.A0}
	sensor.Configure(machine.ADCConfig{})

	average := int(sensor.Get())
	for {
		// Mix in a bit of every measurement, to remove the noise.
		average += (int(sensor.Get()) - average) / 4

		bar := average * width / 65536
		println("|"+strings.Repeat("#", bar)+strings.Repeat(" ", width-bar)+"|", average)
		time.Sleep(200 * time.Millisecond)
	}
}
