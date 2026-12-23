// Press the buttons in the secret order to open the lock: 1, 3, 2, 2.
// Use the buttons, or the keys 1 to 3. Any button closes it again.
package main

import (
	"image/color"
	"machine"
	"time"

	"tinygo.org/x/drivers/servo"
	"tinygo.org/x/drivers/ws2812"
)

var (
	secret  = [4]int{1, 3, 2, 2}
	buttons = []machine.Pin{machine.GP22, machine.GP20, machine.GP18}

	red   = color.RGBA{R: 255}
	green = color.RGBA{G: 255}
	blue  = color.RGBA{B: 255}
	off   = color.RGBA{}
)

const (
	closed = 1000 // µs
	open   = 2000
)

func waitForButton() int {
	for {
		for i, button := range buttons {
			if !button.Get() {
				for !button.Get() {
					time.Sleep(10 * time.Millisecond)
				}
				return i + 1
			}
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func main() {
	for _, button := range buttons {
		button.Configure(machine.PinConfig{Mode: machine.PinInputPullup})
	}
	latch, err := servo.New(machine.PWM4, machine.GP9)
	if err != nil {
		println("could not set up the servo:", err.Error())
		return
	}
	pin := machine.GP15
	pin.Configure(machine.PinConfig{Mode: machine.PinOutput})
	pixel := ws2812.New(pin)
	light := func(c color.RGBA) {
		pixel.WriteColors([]color.RGBA{c})
	}

	for {
		latch.SetMicroseconds(closed)
		light(red)
		println("closed, enter the code")

		// Check at the end, so that nobody knows which number was wrong.
		correct := true
		for _, number := range secret {
			if waitForButton() != number {
				correct = false
			}
			println("*")
			light(blue)
			time.Sleep(100 * time.Millisecond)
			light(red)
		}

		if correct {
			println("open!")
			latch.SetMicroseconds(open)
			light(green)
			waitForButton()
			continue
		}
		println("wrong code")
		for i := 0; i < 5; i++ {
			light(off)
			time.Sleep(100 * time.Millisecond)
			light(red)
			time.Sleep(100 * time.Millisecond)
		}
	}
}
