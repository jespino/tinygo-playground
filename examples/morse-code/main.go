// Send a message in Morse code. Change the text to send your own.
package main

import (
	"machine"
	"time"
)

const (
	message = "SOS TINYGO"
	dot     = 150 * time.Millisecond
	led     = machine.P0
)

var letters = [...]string{
	".-", "-...", "-.-.", "-..", ".", "..-.", "--.", "....", "..", ".---", "-.-", ".-..", "--",
	"-.", "---", ".--.", "--.-", ".-.", "...", "-", "..-", "...-", ".--", "-..-", "-.--", "--..",
}

func send(code string) {
	for i := 0; i < len(code); i++ {
		led.High()
		if code[i] == '-' {
			time.Sleep(3 * dot)
		} else {
			time.Sleep(dot)
		}
		led.Low()
		time.Sleep(dot)
	}
}

func main() {
	led.Configure(machine.PinConfig{Mode: machine.PinOutput})
	for {
		for i := 0; i < len(message); i++ {
			letter := message[i]
			if letter < 'A' || letter > 'Z' {
				time.Sleep(4 * dot)
				continue
			}
			code := letters[letter-'A']
			println(string(rune(letter)), code)
			send(code)
			time.Sleep(2 * dot)
		}
		time.Sleep(6 * dot)
	}
}
