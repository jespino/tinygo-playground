// A badge with your name, to wear at a conference. Change the name below.
// Press A for another color.
package main

import (
	"image/color"
	"machine"
	"time"

	"tinygo.org/x/drivers/pixel"
	"tinygo.org/x/drivers/st7789"
	"tinygo.org/x/drivers/ws2812"
	"tinygo.org/x/tinygl-font"
	"tinygo.org/x/tinygl-font/roboto"
)

const (
	name = "Gopher"
	job  = "TinyGo developer"
)

type T = pixel.RGB565BE

var themes = []color.RGBA{
	{R: 0, G: 125, B: 156, A: 255},
	{R: 206, G: 48, B: 98, A: 255},
	{R: 40, G: 130, B: 60, A: 255},
	{R: 110, G: 60, B: 170, A: 255},
}

var (
	black = pixel.NewColor[T](20, 25, 30)
	white = pixel.NewColor[T](255, 255, 255)
)

func newDisplay() st7789.Device {
	machine.SPI0.Configure(machine.SPIConfig{
		Mode:      3,
		SCK:       machine.SPI0_SCK_PIN,
		SDO:       machine.SPI0_SDO_PIN,
		SDI:       machine.SPI0_SDI_PIN,
		Frequency: 62_500_000,
	})
	display := st7789.New(machine.SPI0, machine.TFT_RST, machine.TFT_WRX, machine.TFT_CS, machine.TFT_BACKLIGHT)
	display.Configure(st7789.Config{Rotation: st7789.ROTATION_270, Height: 320})
	return display
}

// drawText draws one centered line of text, as wide as the display.
func drawText(display *st7789.Device, f font.Font, text string, y, height int, front, back T) {
	line := pixel.NewImage[T](320, height)
	line.FillSolidColor(back)
	x := (320 - f.LineWidth(text)) / 2
	font.Draw(f, text, x, (height+f.Ascent()*3/4)/2, front, line)
	display.DrawBitmap(0, int16(y), line)
}

func drawBadge(display *st7789.Device, theme color.RGBA) {
	back := pixel.NewColor[T](theme.R, theme.G, theme.B)
	drawText(display, roboto.Regular36, "HELLO", 0, 42, white, back)
	drawText(display, roboto.Regular20, "my name is", 42, 28, white, back)
	drawText(display, roboto.Regular48, name, 70, 90, black, white)
	drawText(display, roboto.Regular24, job, 160, 50, black, white)
	display.FillRectangle(0, 210, 320, 30, theme)
}

func blinkEyes() {
	machine.NEOPIXELS.Configure(machine.PinConfig{Mode: machine.PinOutput})
	eyes := ws2812.New(machine.NEOPIXELS)
	open := color.RGBA{R: 40, G: 60, B: 80}
	for {
		eyes.WriteColors([]color.RGBA{open, open})
		time.Sleep(3 * time.Second)
		eyes.WriteColors([]color.RGBA{{}, {}})
		time.Sleep(150 * time.Millisecond)
	}
}

func main() {
	go blinkEyes()

	button := machine.BUTTON_A
	button.Configure(machine.PinConfig{Mode: machine.PinInputPullup})
	display := newDisplay()

	for i := 0; ; i++ {
		drawBadge(&display, themes[i%len(themes)])
		for !button.Get() {
			time.Sleep(20 * time.Millisecond)
		}
		for button.Get() {
			time.Sleep(20 * time.Millisecond)
		}
	}
}
