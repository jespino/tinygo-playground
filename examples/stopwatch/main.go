// Press the side button to start and stop, hold it to go back to zero.
// Click on the button at the right of the watch, or press B.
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

var (
	black = pixel.NewColor[T](0, 0, 0)
	white = pixel.NewColor[T](255, 255, 255)
	green = pixel.NewColor[T](80, 220, 120)
	red   = pixel.NewColor[T](255, 90, 90)
)

func twoDigits(n int64) string {
	return string([]byte{byte('0' + n/10%10), byte('0' + n%10)})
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
	display.FillScreen(black.RGBA())

	backlight := machine.LCD_BACKLIGHT_MID
	backlight.Configure(machine.PinConfig{Mode: machine.PinOutput})
	backlight.Low() // on

	// The button connects these two pins.
	machine.BUTTON_OUT.Configure(machine.PinConfig{Mode: machine.PinOutput})
	machine.BUTTON_OUT.High()
	button := machine.BUTTON_IN
	button.Configure(machine.PinConfig{Mode: machine.PinInputPulldown})

	line := pixel.NewImage[T](240, 56)
	draw := func(f font.Font, text string, y int16, c T) {
		line.FillSolidColor(black)
		font.Draw(f, text, (240-f.LineWidth(text))/2, 44, c, line)
		display.DrawBitmap(0, y, line)
	}

	var (
		elapsed    time.Duration // measured before the last start
		started    time.Time
		running    bool
		wasPressed bool
		pressedAt  time.Time
		status     string
	)
	for {
		pressed := button.Get()
		if pressed && !wasPressed {
			pressedAt = time.Now()
			if running {
				elapsed += time.Since(started)
			} else {
				started = time.Now()
			}
			running = !running
		}
		if pressed && time.Since(pressedAt) > time.Second {
			running = false
			elapsed = 0
		}
		wasPressed = pressed

		total := elapsed
		if running {
			total += time.Since(started)
		}
		ms := total.Milliseconds()
		draw(roboto.Regular48, twoDigits(ms/60000)+":"+twoDigits(ms/1000%60)+"."+twoDigits(ms/10%100), 80, white)

		newStatus, statusColor := "stopped", red
		if running {
			newStatus, statusColor = "running", green
		}
		if newStatus != status {
			status = newStatus
			draw(roboto.Regular24, status, 140, statusColor)
		}
		time.Sleep(30 * time.Millisecond)
	}
}
