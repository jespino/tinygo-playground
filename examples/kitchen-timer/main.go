// Every press adds 5 seconds. The ring shows the time that is left, and the
// buzzer sounds at the end.
package main

import (
	"image/color"
	"machine"
	"time"

	"tinygo.org/x/drivers/tone"
	"tinygo.org/x/drivers/ws2812"
)

const (
	button = machine.GP14
	pixels = 24
	extra  = 5 * time.Second
	full   = 60 * time.Second // the time for a full ring
)

func main() {
	button.Configure(machine.PinConfig{Mode: machine.PinInputPullup})
	speaker, err := tone.New(machine.PWM5, machine.GP11)
	if err != nil {
		println("could not set up the buzzer:", err.Error())
		return
	}
	pin := machine.GP2
	pin.Configure(machine.PinConfig{Mode: machine.PinOutput})
	ring := ws2812.New(pin)

	// Send the presses over a channel, so that none are missed.
	presses := make(chan struct{}, 10)
	go func() {
		wasPressed := false
		for {
			pressed := !button.Get()
			if pressed && !wasPressed {
				presses <- struct{}{}
			}
			wasPressed = pressed
			time.Sleep(15 * time.Millisecond)
		}
	}()

	var colors [pixels]color.RGBA
	draw := func(left time.Duration) {
		lit := int((left*pixels + full - 1) / full)
		for i := range colors {
			colors[i] = color.RGBA{}
			if i < lit {
				colors[i] = color.RGBA{R: uint8(200 - i*8), G: uint8(20 + i*8)}
			}
		}
		ring.WriteColors(colors[:])
	}

	for {
		draw(0)
		println("press the button to start")
		<-presses
		end := time.Now().Add(extra)
		for time.Until(end) > 0 {
			select {
			case <-presses:
				end = end.Add(extra)
				if time.Until(end) > full {
					end = time.Now().Add(full)
				}
				println("seconds left:", int(time.Until(end).Seconds()+0.5))
			case <-time.After(50 * time.Millisecond):
			}
			draw(time.Until(end))
		}

		println("ready!")
		for i := 0; i < 6; i++ {
			speaker.SetNote(tone.C6)
			time.Sleep(120 * time.Millisecond)
			speaker.Stop()
			time.Sleep(120 * time.Millisecond)
		}
	}
}
