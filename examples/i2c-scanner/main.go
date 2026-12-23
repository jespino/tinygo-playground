// Find out which devices are connected to the I2C bus.
package main

import (
	"fmt"
	"machine"
	"time"
)

var names = map[uint16]string{
	0x3C: "SSD1306 display",
	0x68: "MPU6050 motion sensor",
	0x76: "BME280 weather sensor",
}

func main() {
	bus := machine.I2C0
	bus.Configure(machine.I2CConfig{SDA: machine.GP4, SCL: machine.GP5})

	for {
		fmt.Println("scanning...")
		found := 0
		// Other addresses are reserved.
		for address := uint16(0x08); address < 0x78; address++ {
			// Only a device with this address will respond.
			if bus.Tx(address, []byte{0}, []byte{0}) != nil {
				continue
			}
			found++
			name, known := names[address]
			if !known {
				name = "something unknown"
			}
			fmt.Printf("  0x%02X  %s\n", address, name)
		}
		fmt.Println("devices found:", found)
		time.Sleep(5 * time.Second)
	}
}
