// Keep a camera level with two servos, even when the hand moves.
// Select the MPU6050 and move roll and pitch.
package main

import (
	"machine"
	"math"
	"time"

	"tinygo.org/x/drivers/mpu6050"
	"tinygo.org/x/drivers/servo"
)

func main() {
	machine.I2C0.Configure(machine.I2CConfig{SDA: machine.GP4, SCL: machine.GP5})
	sensor := mpu6050.New(machine.I2C0)
	if err := sensor.Configure(); err != nil || !sensor.Connected() {
		println("motion sensor not found")
		return
	}

	// One PWM can control two servos.
	servos, err := servo.NewArray(machine.PWM7)
	if err != nil {
		println("could not set up the servos:", err.Error())
		return
	}
	rollServo, _ := servos.Add(machine.GP14)
	pitchServo, _ := servos.Add(machine.GP15)

	const interval = 20 * time.Millisecond
	var roll, pitch float64 // degrees
	for tick := 0; ; tick++ {
		ax, ay, az := sensor.ReadAcceleration()
		gx, gy, _ := sensor.ReadRotation()
		x, y, z := float64(ax), float64(ay), float64(az)
		accelRoll := math.Atan2(y, z) * 180 / math.Pi
		accelPitch := math.Atan2(-x, math.Sqrt(y*y+z*z)) * 180 / math.Pi

		// The gyroscope is fast but drifts, the accelerometer is slow but right.
		// Mixing them is called a complementary filter.
		roll = 0.9*(roll+float64(gx)/1e6*interval.Seconds()) + 0.1*accelRoll
		pitch = 0.9*(pitch+float64(gy)/1e6*interval.Seconds()) + 0.1*accelPitch

		rollServo.SetMicroseconds(pulse(-roll))
		pitchServo.SetMicroseconds(pulse(-pitch))
		if tick%25 == 0 {
			println("roll:", int(roll), "pitch:", int(pitch))
		}
		time.Sleep(interval)
	}
}

// pulse converts an angle to the length of a servo pulse.
func pulse(angle float64) int16 {
	angle = min(max(angle, -45), 45)
	return int16(1500 + angle*500/45)
}
