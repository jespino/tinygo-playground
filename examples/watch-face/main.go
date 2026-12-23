// An analog watch with smooth hands.
package main

import (
	"machine"
	"math"
	"time"

	"tinygo.org/x/drivers/pixel"
	"tinygo.org/x/drivers/st7789"
)

type T = pixel.RGB565BE

const (
	size = 240
	// There is not enough memory for all pixels, so draw the watch in parts.
	partHeight = 40
)

// The watch doesn't know the time when it starts, so set it here.
const startTime = 10*time.Hour + 8*time.Minute

type hand struct {
	x, y          float32 // direction
	length, width float32
	r, g, b       float32
}

func newHand(turns float64, length, width, r, g, b float32) hand {
	sin, cos := math.Sincos(turns * 2 * math.Pi)
	return hand{float32(sin), float32(-cos), length, width, r, g, b}
}

// coverage returns how much of the pixel is covered by the hand, from 0 to 1.
func (h *hand) coverage(x, y float32) float32 {
	along := x*h.x + y*h.y
	along = min(max(along, 0), h.length)
	x -= along * h.x
	y -= along * h.y
	distance := float32(math.Sqrt(float64(x*x + y*y)))
	return min(max(h.width/2-distance+0.5, 0), 1)
}

func drawWatch(display *st7789.Device, buffer pixel.Image[T], now time.Duration) {
	second := math.Floor(now.Seconds())
	hands := []hand{
		newHand(second/(12*3600), 60, 9, 235, 240, 245),
		newHand(second/3600, 90, 6, 235, 240, 245),
		newHand(second/60, 100, 3, 0, 190, 230),
	}
	var marks [12]hand
	for i := range marks {
		marks[i] = newHand(float64(i)/12, 4, 4, 120, 135, 145)
	}

	for top := 0; top < size; top += partHeight {
		for row := 0; row < partHeight; row++ {
			for column := 0; column < size; column++ {
				x := float32(column) - size/2 + 0.5
				y := float32(top+row) - size/2 + 0.5
				var r, g, b float32 = 12, 16, 20
				mix := func(h *hand, x, y float32) {
					amount := h.coverage(x, y)
					r += (h.r - r) * amount
					g += (h.g - g) * amount
					b += (h.b - b) * amount
				}
				if x*x+y*y > 100*100 {
					for i := range marks {
						mix(&marks[i], x-marks[i].x*106, y-marks[i].y*106)
					}
				} else {
					for i := range hands {
						mix(&hands[i], x, y)
					}
				}
				buffer.Set(column, row, pixel.NewColor[T](uint8(r), uint8(g), uint8(b)))
			}
		}
		display.DrawBitmap(0, int16(top), buffer)
	}
}

func main() {
	machine.SPI0.Configure(machine.SPIConfig{
		Frequency: 8_000_000,
		SCK:       machine.LCD_SCK,
		SDO:       machine.LCD_SDI,
		Mode:      3,
	})
	display := st7789.New(machine.SPI0, machine.LCD_RESET, machine.LCD_RS, machine.LCD_CS, machine.NoPin)
	display.Configure(st7789.Config{Width: size, Height: size})

	backlight := machine.LCD_BACKLIGHT_MID
	backlight.Configure(machine.PinConfig{Mode: machine.PinOutput})
	backlight.Low() // on

	buffer := pixel.NewImage[T](size, partHeight)
	boot := time.Now()
	for {
		now := startTime + time.Since(boot)
		drawWatch(&display, buffer, now)

		// Wait for the next second.
		now = startTime + time.Since(boot)
		time.Sleep(time.Second - now%time.Second)
	}
}
