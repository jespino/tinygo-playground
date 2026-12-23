// Show a beating heart on the LED matrix.
package main

import (
	"machine"
	"time"

	"tinygo.org/x/drivers/microbitmatrix"
)

var bigHeart = [5]string{
	".#.#.",
	"#####",
	"#####",
	".###.",
	"..#..",
}

var smallHeart = [5]string{
	".....",
	".#.#.",
	".###.",
	"..#..",
	".....",
}

var matrix microbitmatrix.Device

func show(picture [5]string, duration time.Duration) {
	matrix.ClearDisplay()
	for y, row := range picture {
		for x, dot := range row {
			if dot == '#' {
				matrix.SetPixel(int16(x), int16(y), microbitmatrix.BrightnessFull)
			}
		}
	}
	// Only one row can be on at a time, so keep refreshing the matrix.
	for start := time.Now(); time.Since(start) < duration; {
		matrix.Display()
	}
}

func main() {
	matrix = microbitmatrix.New()
	matrix.Configure(microbitmatrix.Config{})
	println("this microcontroller runs at", machine.CPUFrequency()/1_000_000, "MHz")

	for {
		show(bigHeart, 500*time.Millisecond)
		show(smallHeart, 200*time.Millisecond)
	}
}
