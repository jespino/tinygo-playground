// Give a plant some water when the soil is dry.
// Select the soil sensor and move the slider below 30%.
package main

import (
	"machine"
	"time"
)

const (
	pump      = machine.GP15
	dry       = 30 // percent
	pumpTime  = 2 * time.Second
	soakTime  = 4 * time.Second
	maxDoses  = 3
	checkTime = 500 * time.Millisecond
)

func main() {
	machine.InitADC()
	sensor := machine.ADC{Pin: machine.GP26}
	sensor.Configure(machine.ADCConfig{})
	pump.Configure(machine.PinConfig{Mode: machine.PinOutput})

	// The voltage of this kind of sensor goes down when the soil gets wet.
	// These numbers are for the simulated sensor, so measure your own.
	const dryValue, wetValue = 0.85 * 65535, 0.40 * 65535
	moisture := func() int {
		return int((dryValue - float32(sensor.Get())) * 100 / (dryValue - wetValue))
	}

	doses := 0
	for {
		percent := moisture()
		println("moisture:", percent, "%")
		if percent >= dry {
			doses = 0
			time.Sleep(checkTime)
			continue
		}
		if doses == maxDoses {
			println("still dry, is the tank empty?")
			time.Sleep(soakTime)
			continue
		}

		// Water needs time to reach the sensor, so wait after every dose.
		doses++
		println("watering...")
		pump.High()
		time.Sleep(pumpTime)
		pump.Low()
		time.Sleep(soakTime)
	}
}
