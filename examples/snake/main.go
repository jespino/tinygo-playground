// The classic Snake game. Click on the board, then use the arrow keys.
package main

import (
	"image/color"
	"machine"
	"math/rand"
	"time"

	"tinygo.org/x/drivers/st7789"
)

const (
	columns, rows = 16, 12
	cell          = 20 // pixels
)

type point struct{ x, y int16 }

var (
	background = color.RGBA{R: 16, G: 24, B: 28, A: 255}
	green      = color.RGBA{R: 90, G: 200, B: 90, A: 255}
	head       = color.RGBA{R: 190, G: 255, B: 120, A: 255}
	red        = color.RGBA{R: 240, G: 60, B: 60, A: 255}

	display st7789.Device
)

var directions = map[machine.Pin]point{
	machine.BUTTON_LEFT:  {-1, 0},
	machine.BUTTON_RIGHT: {1, 0},
	machine.BUTTON_UP:    {0, -1},
	machine.BUTTON_DOWN:  {0, 1},
}

func drawCell(p point, c color.RGBA) {
	display.FillRectangle(p.x*cell+1, p.y*cell+1, cell-2, cell-2, c)
}

func contains(snake []point, p point) bool {
	for _, part := range snake {
		if part == p {
			return true
		}
	}
	return false
}

func newApple(snake []point) point {
	for {
		apple := point{int16(rand.Intn(columns)), int16(rand.Intn(rows))}
		if !contains(snake, apple) {
			drawCell(apple, red)
			return apple
		}
	}
}

// play runs one game and returns the number of apples that were eaten.
func play() int {
	display.FillScreen(background)
	snake := []point{{5, 6}, {4, 6}, {3, 6}} // the head comes first
	for _, part := range snake {
		drawCell(part, green)
	}
	apple := newApple(snake)
	direction := point{1, 0}
	score := 0

	for {
		next := direction
		delay := time.Duration(max(200-score*5, 80)) * time.Millisecond
		for start := time.Now(); time.Since(start) < delay; {
			for button, d := range directions {
				// The snake can't turn around in one step.
				if !button.Get() && d.x != -direction.x && d.y != -direction.y {
					next = d
				}
			}
			time.Sleep(5 * time.Millisecond)
		}
		direction = next

		front := point{snake[0].x + direction.x, snake[0].y + direction.y}
		tail := snake[len(snake)-1]
		if front.x < 0 || front.x >= columns || front.y < 0 || front.y >= rows || contains(snake[:len(snake)-1], front) {
			return score
		}

		drawCell(snake[0], green)
		if front == apple {
			snake = append(snake, tail)
		} else {
			drawCell(tail, background)
		}
		copy(snake[1:], snake)
		snake[0] = front
		drawCell(front, head)
		if front == apple {
			score++
			println("score:", score)
			apple = newApple(snake)
		}
	}
}

func main() {
	machine.SPI0.Configure(machine.SPIConfig{
		Mode:      3,
		SCK:       machine.SPI0_SCK_PIN,
		SDO:       machine.SPI0_SDO_PIN,
		SDI:       machine.SPI0_SDI_PIN,
		Frequency: 62_500_000,
	})
	display = st7789.New(machine.SPI0, machine.TFT_RST, machine.TFT_WRX, machine.TFT_CS, machine.TFT_BACKLIGHT)
	display.Configure(st7789.Config{Rotation: st7789.ROTATION_270, Height: 320})
	for button := range directions {
		button.Configure(machine.PinConfig{Mode: machine.PinInputPullup})
	}

	for {
		score := play()
		println("game over, score:", score)
		time.Sleep(2 * time.Second)
	}
}
