// Catch the falling dots. Move left with button A and right with button B.
package main

import (
	"machine"
	"math/rand"
	"time"

	"tinygo.org/x/drivers/microbitmatrix"
)

var matrix microbitmatrix.Device

func pressed(button machine.Pin, was *bool) bool {
	now := !button.Get()
	clicked := now && !*was
	*was = now
	return clicked
}

func main() {
	left, right := machine.BUTTONA, machine.BUTTONB
	left.Configure(machine.PinConfig{Mode: machine.PinInputPullup})
	right.Configure(machine.PinConfig{Mode: machine.PinInputPullup})
	matrix = microbitmatrix.New()
	matrix.Configure(microbitmatrix.Config{})

	var leftWas, rightWas bool
	for {
		player := int16(2)
		score, lives := 0, 3
		for lives > 0 {
			dot := int16(rand.Intn(5))
			// The dots fall faster when the score gets higher.
			delay := 400*time.Millisecond - time.Duration(min(score, 25))*10*time.Millisecond
			for y := int16(0); y < 5; y++ {
				for start := time.Now(); time.Since(start) < delay; {
					if pressed(left, &leftWas) {
						player = max(player-1, 0)
					}
					if pressed(right, &rightWas) {
						player = min(player+1, 4)
					}
					matrix.ClearDisplay()
					matrix.SetPixel(dot, y, microbitmatrix.BrightnessFull)
					matrix.SetPixel(player, 4, microbitmatrix.BrightnessFull)
					matrix.Display()
				}
			}
			if dot == player {
				score++
				println("caught! score:", score)
			} else {
				lives--
				println("missed! lives left:", lives)
			}
		}
		println("game over, score:", score)
		for i := int16(0); i < 25; i++ {
			matrix.SetPixel(i%5, i/5, microbitmatrix.BrightnessFull)
			matrix.Display()
			matrix.Display()
		}
	}
}
