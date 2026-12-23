// Scroll a text over the LED matrix. Change it to your own name.
package main

import (
	"time"

	"tinygo.org/x/drivers/microbitmatrix"
	"tinygo.org/x/tinyfont"
)

const text = "HELLO TINYGO"

func main() {
	matrix := microbitmatrix.New()
	matrix.Configure(microbitmatrix.Config{})
	width, _ := tinyfont.LineWidth(&tinyfont.TomThumb, text)

	for {
		// Start just outside the right edge and move to the left.
		for x := int16(5); x > -int16(width); x-- {
			matrix.ClearDisplay()
			tinyfont.WriteLine(&matrix, &tinyfont.TomThumb, x, 5, text, microbitmatrix.BrightnessFull)
			for start := time.Now(); time.Since(start) < 120*time.Millisecond; {
				matrix.Display()
			}
		}
	}
}
