// Roll the marble to the target by tilting the badge.
// Tilt your phone, or select the board and move the sliders.
package main

import (
	"machine"
	"math/rand"
	"time"

	"tinygo.org/x/drivers/lis3dh"
	"tinygo.org/x/drivers/pixel"
	"tinygo.org/x/drivers/st7789"
)

type T = pixel.RGB565BE

const (
	width, height = 320, 240
	marbleRadius  = 10
	targetRadius  = 18
	maxSpeed      = 6 // pixels per frame
)

var (
	table  = pixel.NewColor[T](24, 60, 48)
	steel  = pixel.NewColor[T](210, 220, 230)
	shine  = pixel.NewColor[T](255, 255, 255)
	gold   = pixel.NewColor[T](250, 190, 40)
	hollow = pixel.NewColor[T](10, 20, 18)

	marbleX, marbleY float32 = width / 2, height / 2
	targetX, targetY int     = 60, 60

	display st7789.Device
)

func inCircle(x, y, centerX, centerY, radius int) bool {
	x, y = x-centerX, y-centerY
	return x*x+y*y <= radius*radius
}

// colorAt returns the color of one pixel of the game.
func colorAt(x, y int) T {
	mx, my := int(marbleX), int(marbleY)
	switch {
	case inCircle(x, y, mx-3, my-3, 3):
		return shine
	case inCircle(x, y, mx, my, marbleRadius):
		return steel
	case inCircle(x, y, targetX, targetY, targetRadius-4):
		return hollow
	case inCircle(x, y, targetX, targetY, targetRadius):
		return gold
	}
	return table
}

// draw updates a square around the given position.
func draw(centerX, centerY, size int, buffer pixel.Image[T]) {
	left := min(max(centerX-size/2, 0), width-size)
	top := min(max(centerY-size/2, 0), height-size)
	for y := 0; y < size; y++ {
		for x := 0; x < size; x++ {
			buffer.Set(x, y, colorAt(left+x, top+y))
		}
	}
	display.DrawBitmap(int16(left), int16(top), buffer)
}

// move returns the new position and speed in one direction.
func move(position, speed, acceleration, size float32) (float32, float32) {
	speed = min(max(speed+acceleration, -maxSpeed), maxSpeed) * 0.99
	position += speed
	if position < marbleRadius || position > size-marbleRadius {
		position = min(max(position, marbleRadius), size-marbleRadius)
		speed *= -0.5 // bounce
	}
	return position, speed
}

func main() {
	machine.I2C0.Configure(machine.I2CConfig{SDA: machine.I2C0_SDA_PIN, SCL: machine.I2C0_SCL_PIN})
	sensor := lis3dh.New(machine.I2C0)
	sensor.Configure()
	sensor.SetRange(lis3dh.RANGE_2_G)

	machine.SPI0.Configure(machine.SPIConfig{
		Mode:      3,
		SCK:       machine.SPI0_SCK_PIN,
		SDO:       machine.SPI0_SDO_PIN,
		SDI:       machine.SPI0_SDI_PIN,
		Frequency: 62_500_000,
	})
	display = st7789.New(machine.SPI0, machine.TFT_RST, machine.TFT_WRX, machine.TFT_CS, machine.TFT_BACKLIGHT)
	display.Configure(st7789.Config{Rotation: st7789.ROTATION_270, Height: 320})
	display.FillScreen(table.RGBA())

	marbleBuffer := pixel.NewImage[T](2*(marbleRadius+maxSpeed)+2, 2*(marbleRadius+maxSpeed)+2)
	targetBuffer := pixel.NewImage[T](2*targetRadius+2, 2*targetRadius+2)
	marbleSize, _ := marbleBuffer.Size()
	targetSize, _ := targetBuffer.Size()
	draw(targetX, targetY, targetSize, targetBuffer)

	var speedX, speedY float32
	score := 0
	for {
		// The sensor is on the back of the badge, so Y is reversed.
		x, y, _, _ := sensor.ReadAcceleration()
		marbleX, speedX = move(marbleX, speedX, -float32(x)/1e6, width)
		marbleY, speedY = move(marbleY, speedY, -float32(y)/1e6, height)
		draw(int(marbleX), int(marbleY), marbleSize, marbleBuffer)

		if inCircle(int(marbleX), int(marbleY), targetX, targetY, 10) {
			score++
			println("score:", score)
			oldX, oldY := targetX, targetY
			targetX = 30 + rand.Intn(width-60)
			targetY = 30 + rand.Intn(height-60)
			draw(oldX, oldY, targetSize, targetBuffer)
			draw(targetX, targetY, targetSize, targetBuffer)
		}
		time.Sleep(16 * time.Millisecond)
	}
}
