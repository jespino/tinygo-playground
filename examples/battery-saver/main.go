// The display uses the most energy in a watch, so turn it off when it isn't
// used. Press the side button (or B) to wake it up, and look at the Power tab.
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

const (
	// The watch doesn't know the time when it starts, so set it here.
	hour, minute = 10, 8

	dimAfter   = 4 * time.Second
	sleepAfter = 7 * time.Second
)

var backlights = []machine.Pin{
	machine.LCD_BACKLIGHT_LOW,
	machine.LCD_BACKLIGHT_MID,
	machine.LCD_BACKLIGHT_HIGH,
}

// setBrightness changes the brightness, from 0 (off) to 7.
func setBrightness(level int) {
	for i, light := range backlights {
		light.Set(level>>i&1 == 0) // they turn on when the pin is low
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
	display.Configure(st7789.Config{Width: 240, Height: 240})

	black := pixel.NewColor[T](0, 0, 0)
	orange := pixel.NewColor[T](255, 170, 60)
	display.FillScreen(black.RGBA())
	for _, light := range backlights {
		light.Configure(machine.PinConfig{Mode: machine.PinOutput})
	}

	// The button connects these two pins.
	machine.BUTTON_OUT.Configure(machine.PinConfig{Mode: machine.PinOutput})
	machine.BUTTON_OUT.High()
	button := machine.BUTTON_IN
	button.Configure(machine.PinConfig{Mode: machine.PinInputPulldown})

	line := pixel.NewImage[T](240, 60)
	start := time.Now()
	draw := func() {
		clock := time.Date(2025, 1, 1, hour, minute, 0, 0, time.UTC)
		text := clock.Add(time.Since(start)).Format("15:04:05")
		line.FillSolidColor(black)
		font.Draw(roboto.Regular48, text, (240-roboto.Regular48.LineWidth(text))/2, 46, orange, line)
		display.DrawBitmap(0, 90, line)
	}

	for {
		println("awake")
		draw()
		setBrightness(7)
		for lastPress := time.Now(); time.Since(lastPress) < sleepAfter; {
			if button.Get() {
				lastPress = time.Now()
				setBrightness(7)
			}
			if time.Since(lastPress) > dimAfter {
				setBrightness(1)
			}
			draw()
			time.Sleep(100 * time.Millisecond)
		}

		println("sleeping")
		setBrightness(0)
		display.Sleep(true)
		for !button.Get() {
			time.Sleep(100 * time.Millisecond)
		}
		display.Sleep(false)
	}
}
