// The fan turns faster when it gets warmer.
// Select the BME280 and move the temperature.
package main

import (
	"machine"
	"time"

	"tinygo.org/x/drivers/bme280"
)

const (
	start = 24_000 // the fan starts at 24°C
	full  = 34_000 // and runs at full speed at 34°C

	// A motor doesn't move when it gets too little power.
	slowest = 30 // percent
)

func main() {
	machine.I2C0.Configure(machine.I2CConfig{SDA: machine.SDA_PIN, SCL: machine.SCL_PIN})
	sensor := bme280.New(machine.I2C0)
	sensor.Configure()

	pwm := machine.PWM0
	pwm.Configure(machine.PWMConfig{})
	fan, err := pwm.Channel(machine.D10)
	if err != nil {
		println("no PWM on this pin:", err.Error())
		return
	}
	// The second input of the driver is for the other direction.
	reverse := machine.D9
	reverse.Configure(machine.PinConfig{Mode: machine.PinOutput})
	reverse.Low()

	for {
		speed := int32(0)
		temperature, err := sensor.ReadTemperature()
		if err != nil {
			println("could not read the temperature:", err.Error())
		} else if temperature > start {
			speed = slowest + (temperature-start)*(100-slowest)/(full-start)
			speed = min(speed, 100)
		}
		pwm.Set(fan, pwm.Top()*uint32(speed)/100)
		println(temperature/1000, "°C, fan:", speed, "%")
		time.Sleep(500 * time.Millisecond)
	}
}
