// Conway's Game of Life. Press the button to start with new cells.
// See https://en.wikipedia.org/wiki/Conway%27s_Game_of_Life
package main

import (
	"image/color"
	"machine"
	"math/rand"
	"time"

	"tinygo.org/x/drivers/ws2812"
)

const size = 12

type world [size][size]bool

func randomWorld() (w world) {
	for y := range w {
		for x := range w[y] {
			w[y][x] = rand.Intn(3) == 0
		}
	}
	return
}

// neighbors counts the living cells around this one. The world is round, so
// the left side is connected to the right side.
func (w *world) neighbors(x, y int) int {
	count := 0
	for dy := size - 1; dy <= size+1; dy++ {
		for dx := size - 1; dx <= size+1; dx++ {
			if (dx != size || dy != size) && w[(y+dy)%size][(x+dx)%size] {
				count++
			}
		}
	}
	return count
}

func (w *world) next() (n world) {
	for y := range w {
		for x := range w[y] {
			count := w.neighbors(x, y)
			n[y][x] = count == 3 || count == 2 && w[y][x]
		}
	}
	return
}

func main() {
	button := machine.GP15
	button.Configure(machine.PinConfig{Mode: machine.PinInputPullup})
	pin := machine.GP2
	pin.Configure(machine.PinConfig{Mode: machine.PinOutput})
	grid := ws2812.New(pin)

	current := randomWorld()
	var previous world
	var colors [size * size]color.RGBA
	for {
		for i := range colors {
			colors[i] = color.RGBA{}
			if current[i/size][i%size] {
				colors[i] = color.RGBA{G: 120, B: 60}
				if !previous[i/size][i%size] {
					colors[i] = color.RGBA{R: 120, G: 120} // just born
				}
			}
		}
		grid.WriteColors(colors[:])
		time.Sleep(200 * time.Millisecond)

		// Start again when nothing changes, or when it repeats two pictures.
		next := current.next()
		if !button.Get() || next == current || next == previous {
			next = randomWorld()
			println("a new world")
		}
		previous, current = current, next
	}
}
