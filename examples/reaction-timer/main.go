// Press the button as fast as you can when the LED turns on.
package main

import (
	"machine"
	"time"
)

const (
	led    = machine.D9
	button = machine.D3
)

func pressed() bool {
	return !button.Get()
}

func main() {
	led.Configure(machine.PinConfig{Mode: machine.PinOutput})
	button.Configure(machine.PinConfig{Mode: machine.PinInputPullup})

	best := int64(9999)
	for {
		led.Low()
		println("wait for it...")

		// The last digits of the clock are hard to predict.
		wait := 1500 + time.Now().UnixMicro()%2500
		tooEarly := false
		for start := time.Now(); time.Since(start).Milliseconds() < wait; {
			if pressed() {
				tooEarly = true
				break
			}
			time.Sleep(time.Millisecond)
		}

		if tooEarly {
			println("too early!")
		} else {
			led.High()
			start := time.Now()
			for !pressed() {
				time.Sleep(time.Millisecond)
			}
			reaction := time.Since(start).Milliseconds()
			best = min(best, reaction)
			println("your time:", reaction, "ms, best:", best, "ms")
		}

		for pressed() {
			time.Sleep(10 * time.Millisecond)
		}
		time.Sleep(time.Second)
	}
}
