// Three LEDs blink at their own speed, each in its own goroutine.
package main

import (
	"machine"
	"time"
)

func blink(led machine.Pin, delay time.Duration) {
	led.Configure(machine.PinConfig{Mode: machine.PinOutput})
	for {
		led.High()
		time.Sleep(delay)
		led.Low()
		time.Sleep(delay)
	}
}

func main() {
	go blink(machine.D9, 1000*time.Millisecond)
	go blink(machine.D6, 350*time.Millisecond)
	go blink(machine.D3, 120*time.Millisecond)

	for seconds := 0; ; seconds++ {
		println("main is running too:", seconds)
		time.Sleep(time.Second)
	}
}
