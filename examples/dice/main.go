// Press button A to roll the dice.
package main

import (
	"machine"
	"math/rand"
	"time"

	"tinygo.org/x/drivers/microbitmatrix"
)

var faces = [6][5]string{
	{".....", ".....", "..#..", ".....", "....."},
	{"#....", ".....", ".....", ".....", "....#"},
	{"#....", ".....", "..#..", ".....", "....#"},
	{"#...#", ".....", ".....", ".....", "#...#"},
	{"#...#", ".....", "..#..", ".....", "#...#"},
	{"#...#", ".....", "#...#", ".....", "#...#"},
}

var matrix microbitmatrix.Device

func draw(face [5]string) {
	matrix.ClearDisplay()
	for y, row := range face {
		for x, dot := range row {
			if dot == '#' {
				matrix.SetPixel(int16(x), int16(y), microbitmatrix.BrightnessFull)
			}
		}
	}
}

func refresh(duration time.Duration) {
	for start := time.Now(); time.Since(start) < duration; {
		matrix.Display()
	}
}

func main() {
	button := machine.BUTTONA
	button.Configure(machine.PinConfig{Mode: machine.PinInputPullup})
	matrix = microbitmatrix.New()
	matrix.Configure(microbitmatrix.Config{})
	draw(faces[5])

	for {
		for button.Get() {
			matrix.Display()
		}

		// Nobody can press at exactly the same nanosecond twice.
		random := rand.New(rand.NewSource(time.Now().UnixNano()))
		number := 0
		for i := 1; i <= 10; i++ {
			number = random.Intn(6)
			draw(faces[number])
			refresh(time.Duration(i) * 20 * time.Millisecond)
		}
		println("you rolled", number+1)
	}
}
