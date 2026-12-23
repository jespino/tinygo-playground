// The schedule of a conference. Use up and down to pick a talk, press A to
// read more about it and B to go back.
package main

import (
	"machine"
	"time"

	"tinygo.org/x/drivers/pixel"
	"tinygo.org/x/drivers/st7789"
	"tinygo.org/x/tinygl-font"
	"tinygo.org/x/tinygl-font/roboto"
)

type T = pixel.RGB565BE

type talk struct {
	time, title string
	details     []string
}

var talks = []talk{
	{"09:00", "Registration", []string{"Main hall", "Coffee included"}},
	{"09:30", "Hello, TinyGo", []string{"Room 1", "Your first program on", "a microcontroller"}},
	{"10:30", "Blinking faster", []string{"Room 2", "Timers, PWM and DMA"}},
	{"11:30", "Sensors 101", []string{"Room 1", "Measure all the things"}},
	{"12:30", "Lunch", []string{"Garden", "Bring your badge"}},
	{"13:30", "Goroutines", []string{"Room 1", "Concurrency in 32KB", "of memory"}},
	{"14:30", "Badge hacking", []string{"Workshop area", "Bring a USB cable"}},
	{"16:00", "Lightning talks", []string{"Main hall", "Five minutes each"}},
}

const (
	rows      = 6
	rowHeight = 32
)

var (
	black  = pixel.NewColor[T](15, 20, 25)
	white  = pixel.NewColor[T](255, 255, 255)
	accent = pixel.NewColor[T](0, 125, 156)

	display st7789.Device
	buffer  = pixel.NewImage[T](320, rowHeight)
)

func drawRow(row int, left, right string, back T) {
	buffer.FillSolidColor(back)
	font.Draw(roboto.Regular24, left, 8, 24, white, buffer)
	font.Draw(roboto.Regular24, right, 90, 24, white, buffer)
	display.DrawBitmap(0, int16(row*rowHeight), buffer)
}

func drawList(selected int) {
	drawRow(0, "", "Schedule", accent)
	// Scroll when the selected talk doesn't fit on the display.
	first := max(selected-rows+1, 0)
	for row := 0; row < rows; row++ {
		back := black
		if first+row == selected {
			back = pixel.NewColor[T](60, 80, 90)
		}
		drawRow(row+1, talks[first+row].time, talks[first+row].title, back)
	}
}

func drawDetails(talk talk) {
	drawRow(0, talk.time, talk.title, accent)
	for row := 0; row < rows; row++ {
		text := ""
		if row > 0 && row <= len(talk.details) {
			text = talk.details[row-1]
		}
		drawRow(row+1, text, "", black)
	}
}

// waitForButton returns the first button that is pressed.
func waitForButton(buttons ...machine.Pin) machine.Pin {
	for {
		for _, button := range buttons {
			if !button.Get() {
				for !button.Get() {
					time.Sleep(20 * time.Millisecond)
				}
				return button
			}
		}
		time.Sleep(20 * time.Millisecond)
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
	for _, button := range []machine.Pin{machine.BUTTON_UP, machine.BUTTON_DOWN, machine.BUTTON_A, machine.BUTTON_B} {
		button.Configure(machine.PinConfig{Mode: machine.PinInputPullup})
	}

	selected := 0
	display.FillRectangle(0, (rows+1)*rowHeight, 320, 240-(rows+1)*rowHeight, black.RGBA())
	for {
		drawList(selected)
		switch waitForButton(machine.BUTTON_UP, machine.BUTTON_DOWN, machine.BUTTON_A) {
		case machine.BUTTON_UP:
			selected = max(selected-1, 0)
		case machine.BUTTON_DOWN:
			selected = min(selected+1, len(talks)-1)
		case machine.BUTTON_A:
			drawDetails(talks[selected])
			waitForButton(machine.BUTTON_B)
		}
	}
}
