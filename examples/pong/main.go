// Play Pong against the computer. Drag the joystick up and down.
package main

import (
	"image/color"
	"machine"
	"strconv"
	"time"

	"tinygo.org/x/drivers/ssd1306"
	"tinygo.org/x/tinydraw"
	"tinygo.org/x/tinyfont"
	"tinygo.org/x/tinyfont/proggy"
)

const (
	width, height = 128, 64
	paddle        = 16 // height in pixels
	ball          = 3
)

var white = color.RGBA{R: 255, G: 255, B: 255, A: 255}

func main() {
	machine.I2C0.Configure(machine.I2CConfig{SDA: machine.GP4, SCL: machine.GP5, Frequency: 400_000})
	display := ssd1306.NewI2C(machine.I2C0)
	display.Configure(ssd1306.Config{Width: width, Height: height, Address: 0x3C})

	machine.InitADC()
	joystick := machine.ADC{Pin: machine.GP27}
	joystick.Configure(machine.ADCConfig{})

	var playerScore, computerScore int
	var computer float32 = height / 2
	var x, y float32 = width / 2, height / 2
	var speedX, speedY float32 = 2, 0.8

	serve := func(direction float32) {
		x, y = width/2, height/2
		speedX = 2 * direction
		speedY = -speedY
		println("you", playerScore, "computer", computerScore)
	}
	// hit returns whether the paddle can hit the ball. The place where it hits
	// changes the direction.
	hit := func(center float32) bool {
		if y < center-paddle/2-ball || y > center+paddle/2 {
			return false
		}
		speedX *= -1.05
		speedY = (y + ball/2 - center) * 0.2
		return true
	}

	for {
		player := paddle/2 + float32(65535-int(joystick.Get()))*(height-paddle)/65535

		// The computer isn't fast enough to win every time.
		computer += min(max(y-computer, -1.1), 1.1)
		computer = min(max(computer, paddle/2), height-paddle/2)

		x += speedX
		y += speedY
		if y < 0 || y > height-ball {
			y = min(max(y, 0), height-ball)
			speedY = -speedY
		}
		if x < 4 && speedX < 0 && !hit(player) && x < 0 {
			computerScore++
			serve(1)
		}
		if x > width-4-ball && speedX > 0 && !hit(computer) && x > width-ball {
			playerScore++
			serve(-1)
		}

		display.ClearBuffer()
		for line := int16(0); line < height; line += 8 {
			tinydraw.Line(&display, width/2, line, width/2, line+3, white)
		}
		tinyfont.WriteLine(&display, &proggy.TinySZ8pt7b, 44, 12, strconv.Itoa(playerScore), white)
		tinyfont.WriteLine(&display, &proggy.TinySZ8pt7b, 78, 12, strconv.Itoa(computerScore), white)
		tinydraw.FilledRectangle(&display, 1, int16(player)-paddle/2, 3, paddle, white)
		tinydraw.FilledRectangle(&display, width-4, int16(computer)-paddle/2, 3, paddle, white)
		tinydraw.FilledRectangle(&display, int16(x), int16(y), ball, ball, white)
		display.Display()
		time.Sleep(20 * time.Millisecond)
	}
}
