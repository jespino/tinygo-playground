//go:build !baremetal && (ae_rp2040 || badger2040_w || badger2040 || challenger_rp2040 || elecrow_rp2040 || feather_rp2040 || gopher_badge || kb2040 || macropad_rp2040 || nano_rp2040 || pico || qtpy_rp2040 || thingplus_rp2040 || thumby || trinkey_qt2040 || tufty2040 || waveshare_rp2040_tiny || waveshare_rp2040_zero || xiao_rp2040)

package machine

// All PWM and I2C instances have the number 0 in machine_rp2040_simulator.go,
// which means that they can't be used at the same time.
func init() {
	for i, pwm := range []*timerType{PWM0, PWM1, PWM2, PWM3, PWM4, PWM5, PWM6, PWM7} {
		pwm.instance = int32(i)
	}
	I2C1.Bus = 1
}
