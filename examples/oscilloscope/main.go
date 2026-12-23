// Draw two signals on a display, like an oscilloscope.
// Drag the joystick to change them.
package main

import (
	"image/color"
	"machine"
	"time"

	"tinygo.org/x/drivers/st7789"
)

const size = 240 // pixels

var (
	black  = color.RGBA{A: 255}
	gray   = color.RGBA{R: 50, G: 60, B: 65, A: 255}
	yellow = color.RGBA{R: 255, G: 220, B: 40, A: 255}
	cyan   = color.RGBA{R: 40, G: 210, B: 255, A: 255}
)

type signal struct {
	adc      machine.ADC
	color    color.RGBA
	previous int16
}

func main() {
	machine.SPI0.Configure(machine.SPIConfig{
		Frequency: 62_500_000,
		SCK:       machine.GP18,
		SDO:       machine.GP19,
		SDI:       machine.GP16,
		Mode:      3,
	})
	display := st7789.New(machine.SPI0, machine.GP20, machine.GP21, machine.NoPin, machine.NoPin)
	display.Configure(st7789.Config{Width: size, Height: size})
	display.FillScreen(black)

	machine.InitADC()
	signals := []signal{
		{adc: machine.ADC{Pin: machine.GP26}, color: yellow},
		{adc: machine.ADC{Pin: machine.GP27}, color: cyan},
	}
	for i := range signals {
		signals[i].adc.Configure(machine.ADCConfig{})
	}

	for {
		for x := int16(0); x < size; x++ {
			// Clear this column and draw the grid.
			if x%40 == 0 {
				display.FillRectangle(x, 0, 1, size, gray)
			} else {
				display.FillRectangle(x, 0, 1, size, black)
				for y := int16(0); y < size; y += 40 {
					display.SetPixel(x, y, gray)
				}
			}

			// Connect every measurement to the previous one.
			for i := range signals {
				s := &signals[i]
				y := size - 3 - int16(int(s.adc.Get())*(size-3)/65535)
				if x == 0 {
					s.previous = y
				}
				top, bottom := min(y, s.previous), max(y, s.previous)
				display.FillRectangle(x, top, 1, bottom-top+2, s.color)
				s.previous = y
			}
			time.Sleep(10 * time.Millisecond)
		}
	}
}
