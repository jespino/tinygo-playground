//go:build !baremetal

package machine

// SetPeriod updates the period of this PWM peripheral in nanoseconds. Drivers
// for speakers and motors need this method.
func (t *timerType) SetPeriod(period uint64) error {
	return t.Configure(PWMConfig{Period: period})
}
