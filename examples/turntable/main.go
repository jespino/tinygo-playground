// Press the button to turn a product a quarter, to take a photo of each side.
package main

import (
	"machine"
	"time"

	"tinygo.org/x/drivers/easystepper"
)

const (
	button       = machine.D2
	stepsPerTurn = 2048
	photos       = 4
)

func main() {
	button.Configure(machine.PinConfig{Mode: machine.PinInputPullup})

	// The 28BYJ-48 motor needs the second and third pin swapped.
	motor, err := easystepper.New(easystepper.DeviceConfig{
		Pin1:      machine.D11,
		Pin2:      machine.D9,
		Pin3:      machine.D10,
		Pin4:      machine.D8,
		StepCount: stepsPerTurn,
		RPM:       12,
	})
	if err != nil {
		println("could not set up the motor:", err.Error())
		return
	}
	motor.Configure()

	for photo := 0; ; photo = (photo + 1) % photos {
		println("ready for photo", photo+1)
		for button.Get() {
			time.Sleep(10 * time.Millisecond)
		}
		if photo < photos-1 {
			motor.Move(stepsPerTurn / photos)
		} else {
			// Go back, so that the cables don't get twisted.
			motor.Move(-stepsPerTurn / photos * (photos - 1))
		}
		motor.Off() // saves energy
	}
}
