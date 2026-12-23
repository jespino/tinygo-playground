//go:build !baremetal && pico

package machine

// ADC pins of the RP2040, these are only defined for the real chip.
const (
	ADC0 Pin = GPIO26
	ADC1 Pin = GPIO27
	ADC2 Pin = GPIO28
	ADC3 Pin = GPIO29
)
