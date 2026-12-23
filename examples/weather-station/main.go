// Show the temperature, humidity and air pressure on a small display.
// Select the BME280 and move the sliders.
package main

import (
	"fmt"
	"machine"
	"time"

	"image/color"

	"tinygo.org/x/drivers/bme280"
	"tinygo.org/x/drivers/ssd1306"
	"tinygo.org/x/tinydraw"
	"tinygo.org/x/tinyfont"
	"tinygo.org/x/tinyfont/freesans"
	"tinygo.org/x/tinyfont/proggy"
)

var white = color.RGBA{R: 255, G: 255, B: 255, A: 255}

func main() {
	machine.I2C0.Configure(machine.I2CConfig{
		SDA:       machine.SDA_PIN,
		SCL:       machine.SCL_PIN,
		Frequency: 400_000,
	})
	display := ssd1306.NewI2C(machine.I2C0)
	display.Configure(ssd1306.Config{Width: 128, Height: 64, Address: 0x3C})
	sensor := bme280.New(machine.I2C0)
	sensor.Configure()

	for {
		display.ClearBuffer()
		if sensor.Connected() {
			temperature, _ := sensor.ReadTemperature() // 0.001 °C
			humidity, _ := sensor.ReadHumidity()       // 0.01 %
			pressure, _ := sensor.ReadPressure()       // 0.001 Pa

			tinyfont.WriteLine(&display, &freesans.Bold18pt7b, 0, 30, fmt.Sprintf("%.1f C", float32(temperature)/1000), white)
			tinyfont.WriteLine(&display, &proggy.TinySZ8pt7b, 0, 46, fmt.Sprintf("Humidity %d%%", humidity/100), white)
			tinyfont.WriteLine(&display, &proggy.TinySZ8pt7b, 0, 62, fmt.Sprintf("Pressure %d hPa", pressure/100_000), white)

			// A bar for the humidity.
			tinydraw.Rectangle(&display, 90, 38, 38, 9, white)
			tinydraw.FilledRectangle(&display, 90, 38, int16(38*humidity/10_000), 9, white)
		} else {
			tinyfont.WriteLine(&display, &proggy.TinySZ8pt7b, 0, 30, "No sensor found", white)
		}
		display.Display()
		time.Sleep(500 * time.Millisecond)
	}
}
