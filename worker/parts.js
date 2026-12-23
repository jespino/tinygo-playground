'use strict';

// A pin is one pin of a part. It can be in various states (floating, low,
// high) and it's possible to sample the current state (low, high) from it.
class Pin {
  constructor(id, part, state) {
    this.id = id;
    this.part = part;
    this.state = state ? state : 'floating';
    this.net = null;
    this.mode = 'gpio';
    this.pwmPeriod = 0;
    this.pwmDutyCycle = 0;
  }

  // notifyPart sends a pin update notification to the attached part.
  notifyPart() {
    this.part.notifyPinUpdate(this);
  }

  // setState sets the output state of the pin: as low, high, or floating.
  setState(state, mode) {
    mode = mode ? mode : 'gpio';
    if (this.state === state && this.mode === mode)
      return;
    this.mode = mode ? mode : 'gpio';
    this.state = state;
    if (this.net) {
      // setState() might be called while setting up parts, and thus before
      // nets are updated for the first time.
      this.net.updateState();
    }
  }

  // Output a voltage between 0 (ground) and 1 (the supply voltage), or make the
  // pin floating if the level is null.
  setAnalog(level) {
    if (level === null) {
      this.setState('floating');
    } else if (this.state !== 'analog' || this.level !== level) {
      this.state = 'analog';
      this.level = level;
      if (this.net) {
        this.net.updateState();
      }
    }
  }

  // Set the pin state to high or low. It should already be configured as an
  // output pin.
  set(high) {
    let state = high ? 'high' : 'low';
    if (!this.isOutput()) {
      console.warn('pin ' + this.id + ' got set to ' + state + ' while it is configured as ' + this.state);
      return;
    }
    this.setState(state);
  }

  // get() returns the state as read by a Pin.Get() call from Go. It will log a
  // warning when reading from a floating pin.
  get() {
    let state = this.net.state;
    if (state === 'high') {
      return true;
    } else if (state === 'low') {
      return false;
    } else if (state === 'floating') {
      console.warn('reading from floating pin ' + this.id);
      // Return a random value, to simulate a floating input.
      // (This is not exactly accurate, but perhaps more accurate than
      // returning a fixed 'high' or 'low').
      return Math.random() < 0.5;
    } else if (state === 'pullup') {
      return true;
    } else if (state === 'pulldown') {
      return false;
    } else if (state === 'analog') {
      return this.net.isHigh();
    } else {
      console.warn('unknown state: ' + state);
      return false;
    }
  }

  // getNumeric gets a pin state as a numeric value. It doesn't warn for a floating pin.
  getNumeric() {
    let state = this.net.state;
    if (state === 'floating') {
      return 0;
    } else if (state === 'low') {
      return 1;
    } else if (state === 'high') {
      return 2;
    } else if (state === 'pulldown') {
      return 3;
    } else if (state === 'pullup') {
      return 4;
    } else if (state === 'pwm') {
      return 5;
    } else if (state === 'analog') {
      return this.net.isHigh() ? 2 : 1;
    } else {
      console.error('unknown state: ' + state);
      return 0;
    }
  }

  // returns whether this is an output pin, that is, low or high.
  // A pull-up or pull-down doesn't count as an output.
  isOutput() {
    return this.state === 'low' || this.state === 'high';
  }

  // returns whether this is an input pin (which may be a pullup, pulldown, or
  // floating).
  isInput() {
    return !this.isOutput();
  }

  // isConnected returns whether there are any other devices connected to this
  // pin - floating or not. This is used for LEDs.
  isConnected() {
    return this.net.pins.size > 1;
  }

  // Set the period and duty cycle of this pin. This is called from the PWM
  // peripheral.
  setPWM(period, dutyCycle) {
    if (this.state !== 'pwm')
      return;
    this.pwmPeriod = period;
    this.pwmDutyCycle = dutyCycle;
    if (this.net) {
      this.net.updateState();
    }
  }

  // Send a short pulse to all microcontrollers connected to this pin. The
  // duration is in microseconds.
  sendPulse(duration) {
    for (let pin of this.net.pins) {
      if (pin.part instanceof MCU) {
        pin.part.receivePulse(pin, Math.round(duration));
      }
    }
  }

  // writeWS2812 writes a WS2812 buffer to the net.
  writeWS2812(buf) {
    if (!this.isOutput()) {
      // Writing is only possible when this pin is set as an output.
      return;
    }
    for (let pin of this.net.pins) {
      if (pin.mode !== 'ws2812-din' || pin.state !== 'floating')
        continue;
      pin.part.writeWS2812(buf);
    }
  }
}

// Base class for all electronic parts.
class Part {
  constructor(schematic, config) {
    this.schematic = schematic;
    this.id = config.id;
    this.type = config.type;
    this.pins = {};
    this.spiBuses = {};
    this.i2cBuses = {};
    this.pwmInstances = {};
    this.properties = null;
    this.hasUpdate = false;
    this.powerState = new PowerTracker(this);
  }

  // getPin returns a pin by ID. It can be either a pin name (such as PB5) or a
  // pin number (such as 5).
  getPin(id) {
    let pin = this.pins[id];
    if (!pin) {
      console.error('pin:', id);
      throw 'unknown pin';
    }
    return pin;
  }

  // getSPI returns a SPI bus by bus number, or creates one if the bus doesn't
  // exist yet. This bus is initially unconfigured.
  getSPI(bus) {
    let instance = this.spiBuses[bus];
    if (!instance) {
      instance = new SPIBus();
      this.spiBuses[bus] = instance;
    }
    return instance;
  }

  // getI2C returns an I2C bus by bus number, or creates one if the bus doesn't
  // exist yet. The bus is initially unconfigured.
  getI2C(bus) {
    let instance = this.i2cBuses[bus];
    if (!instance) {
      instance = new I2CBus();
      this.i2cBuses[bus] = instance;
    }
    return instance;
  }

  // getPWM returns the given PWM instance number, and creates it if it doesn't
  // exist yet.
  getPWM(number) {
    let instance = this.pwmInstances[number];
    if (!instance) {
      instance = new PWMInstance();
      this.pwmInstances[number] = instance;
    }
    return instance;
  }

  // Notify that one of the pins of this part has changed in state.
  // This can be overridden in subclasses, the default action is to do nothing.
  notifyPinUpdate() {
  }

  // notifyUpdate marks this part as having an update to be sent to the UI.
  notifyUpdate() {
    if (this.hasUpdate)
      return; // already notified
    this.hasUpdate = true;
    this.schematic.notifyUpdate();
  }

  // getState sends the current state to the UI.
  // It's a stub, subclasses should properly implement it.
  getState() {
    console.warn('unimplemented: getState for', this.type);
    return {
      id: this.id,
    };
  }

  // handleInput is called when an input event is received from the UI.
  handleInput() {
    console.warn('unimplemented: handleInput for', this.type);
  }

  // Return the parent ID (everything before the last dot), or '' if there is no
  // parent.
  parentId() {
    let pos = this.id.lastIndexOf('.');
    if (pos < 0) return '';
    return this.id.substring(0, pos);
  }
}

// Track power of a part.
class PowerTracker {
  constructor(part) {
    this.part = part;
    this.current = NaN;
    this.maxCurrent = NaN;
    this.coulombs = 0;
  }

  update(current) {
    if (current === this.current || (isNaN(current) && isNaN(this.current))) {
      // Nothing changed, so don't update anything.
      return;
    }
    if (isNaN(current)) {
      throw 'current must not be NaN';
    }
    if (isNaN(this.current)) {
      // First update.
      this.current = current;
      this.maxCurrent = current;
      let now = performance.now() / 1000;
      this.start = now;
      this.lastUpdate = now;
    } else {
      this.part.schematic.updatePowerContinuously(this.part);
      let now = performance.now() / 1000;
      let timeSinceUpdate = now - this.lastUpdate;
      let coulombs = timeSinceUpdate * this.current; // coulombs since the previous update
      this.coulombs += coulombs;
      this.current = current;
      this.lastUpdate = now;
      if (current > this.maxCurrent) {
        this.maxCurrent = current;
      }
    }
  }

  getState() {
    let now = performance.now() / 1000;
    let timeSinceUpdate = now - this.lastUpdate;
    let timeSinceStart = now - this.start;
    let coulombs = this.coulombs + timeSinceUpdate * this.current;
    let state = {
      current: this.current,
      maxCurrent: this.maxCurrent,
      avgCurrent: coulombs / timeSinceStart,
    };
    return state;
  }
}

// Board implements a generic board with subparts on it. This is needed to
// provide pins to attach wires to: the UI allows creating new wires between
// pins on a board.
class Board extends Part {
  constructor(schematic, config) {
    super(schematic, config);
    for (let name of config.pins) {
      this.pins[name] = new Pin(config.id + '.' + name, this);
    }
    // Standard VCC/GND pin for completeness (most development boards have some
    // 3.3V/GND pins for example).
    this.pins['vcc'] = new Pin(config.id + '.vcc', this, 'high');
    this.pins['gnd'] = new Pin(config.id + '.gnd', this, 'low');
    this.power = {
      id: this.id,
      humanName: config.humanName,
    }
  }

  getState() {
    return {
      id: this.id,
    };
  }
}

// Dummy is a dummy part, that can for example be used to insert a dummy power
// consumption on a board as a catch-all baseload.
class Dummy extends Part {
  constructor(schematic, config) {
    super(schematic, config);
    if (config.current) {
      this.power = {
        id: this.id,
        humanName: config.humanName,
        source: this.parentId(),
      }
      this.powerState.update(config.current);
      this.notifyUpdate();
    }
  }

  getState() {
    return {
      id: this.id,
      power: this.powerState.getState(),
    };
  }
}

// MCU implements a MCU like part, that runs a program, logs to stdout, and
// usually has lots of GPIO pins.
class MCU extends Part {
  bufferMutexIndex = 0;
  bufferSpeedIndex = 1;
  bufferPinIndex = 2;
  bufferI2CBusStatusIndex = this.bufferPinIndex + 256;
  bufferADCIndex = this.bufferI2CBusStatusIndex + 32;
  bufferPulseIndex = this.bufferADCIndex + 256;

  constructor(schematic, config) {
    super(schematic, config);
    this.pins[255] = new Pin(config.id + '.NoPin', this);
    this.pins[255].number = 255;
    for (let [name, number] of Object.entries(config.pins)) {
      let pin = new Pin(config.id + '.' + name, this);
      pin.number = number;
      this.pins[name] = pin;
      this.pins[number] = pin;
    }
  }

  notifyPinUpdate(pin) {
    // Update SharedArrayBuffer that is shared with the runner.
    // But only do this after initialization (all pins are also set to their
    // default state on initialization).
    if (this.workerBuffer !== undefined) {
      this.#storePin(pin.number, pin);
    }
  }

  // Make the pin high for the given number of microseconds. The exact timing is
  // done by the runner, see isPulseActive.
  receivePulse(pin, duration) {
    if (this.workerBuffer !== undefined) {
      let index = this.bufferPulseIndex + pin.number*2;
      Atomics.store(this.workerBuffer, index, duration);
      Atomics.add(this.workerBuffer, index + 1, 1);
    }
  }

  // Store the digital and analog value of a pin in the shared buffer.
  #storePin(number, pin) {
    let level = pin.net.getLevel();
    Atomics.store(this.workerBuffer, this.bufferPinIndex+number, pin.getNumeric());
    Atomics.store(this.workerBuffer, this.bufferADCIndex+number, level === null ? -1 : Math.round(level * 0xffff));
  }

  getState() {
    return {
      id: this.id,
    };
  }

  // Start running the code in a separate web worker.
  async start(sourceData, runnerURL) {
    if (!crossOriginIsolated) {
      // Probably running inside VSCode.
      // Don't start a separate runner (because we have no SharedArrayBuffer),
      // run the runner directly here.
      startRunner(sourceData, msg => this.#handleRunnerMessage(msg));
    } else {
      let runner = new Worker(runnerURL);
      runner.postMessage({
        type: 'start',
        sourceData: sourceData,
      })
      runner.onmessage = (e) => this.#handleRunnerMessage(e.data);
    }
  }

  // Process message coming from the runner.
  async #handleRunnerMessage(msg) {
    if (msg.type === 'started') {
      postMessage({type: 'started'});
      // SharedArrayBuffer shared with the runner. The format is described in
      // the runner.
      this.workerBuffer = new Int32Array(msg.dataBuffer);
      // Update pin states.
      for (let i=0; i<255; i++) {
        let pin = this.pins[i];
        if (pin !== undefined) {
          this.#storePin(i, pin);
        }
      }
    } else if (msg.type === 'pin-configure') {
      this.getPin(msg.pin).setState(msg.state);
      this.#finishedTask();
    } else if (msg.type === 'gpio-set') {
      this.schematic.time = msg.time;
      this.getPin(msg.pin).set(msg.high);
      this.#finishedTask();
    } else if (msg.type === 'pwm-configure') {
      let instance = this.getPWM(msg.instance);
      instance.configure(msg.instance, msg.frequency, msg.top);
    } else if (msg.type === 'pwm-channel-configure') {
      let instance = this.getPWM(msg.instance);
      instance.channelConfigure(msg.channel, this.getPin(msg.pin));
    } else if (msg.type === 'pwm-channel-set') {
      let instance = this.getPWM(msg.instance);
      instance.channelSet(msg.channel, msg.value);
    } else if (msg.type === 'i2c-configure') {
      let bus = this.getI2C(msg.bus);
      bus.configureAsController(this.getPin(msg.scl), this.getPin(msg.sda));
    } else if (msg.type === 'i2c-transfer') {
      let bus = this.getI2C(msg.bus);
      let errCode = bus.transfer(msg.address, msg.w, msg.r);
      Atomics.store(this.workerBuffer, this.bufferI2CBusStatusIndex + msg.bus, errCode);
      this.#finishedTask();
    } else if (msg.type === 'spi-configure') {
      let bus = this.getSPI(msg.bus);
      bus.configureAsController(this.getPin(msg.sck), this.getPin(msg.sdo), this.getPin(msg.sdi));
    } else if (msg.type === 'spi-transfer') {
      let bus = this.getSPI(msg.bus);
      for (let b of msg.data) {
        bus.transfer(b);
      }
      this.#finishedTask();
    } else if (msg.type === 'ws2812-write') {
      this.getPin(msg.pin).writeWS2812(msg.data);
    } else if (msg.type === 'compiling' || msg.type === 'loading' || msg.type === 'exited' || msg.type === 'error' || msg.type === 'stdout') {
      // Just forward the message to the UI.
      postMessage(msg);
    } else {
      console.warn('unknown message from runner:', msg);
    }
  }

  // Mark a task (incoming message) as processed.
  #finishedTask() {
    // Subtract one from the task counter.
    let oldValue = Atomics.sub(this.workerBuffer, this.bufferMutexIndex, 1);
    let newValue = oldValue - 1;
    if (newValue === 0) {
      // Notify the runner that all messages are handled. The runner will wait
      // for this when reading from a GPIO pin to make sure it doesn't read an
      // old value.
      Atomics.notify(this.workerBuffer, this.bufferMutexIndex);
    }
  }

  // Pause or resume the execution of the MCU.
  // It works somewhat like a debugger that pauses execution.
  playpause() {
    let running = Atomics.load(this.workerBuffer, this.bufferSpeedIndex) !== 0;
    running = !running;
    let speed = running ? 1 : 0;
    Atomics.store(this.workerBuffer, this.bufferSpeedIndex, speed);
    Atomics.notify(this.workerBuffer, this.bufferSpeedIndex);
    return speed;
  }
}

// Button implements a typical push button (single pole, normally open).
class Button extends Part {
  constructor(schematic, config) {
    super(schematic, config);
    this.pins.A = new Pin(config.id + '.A', this);
    this.pins.B = new Pin(config.id + '.B', this);
    this.pins.A.connected = this.pins.B;
    this.pins.B.connected = this.pins.A;
    this.properties = {
      humanName: config.humanName,
      id: this.id,
      type: 'text',
    };
    this.pressed = false;
    this.notifyUpdate();
  }

  getState() {
    return {
      id: this.id,
      properties: this.pressed ? 'pressed' : 'released',
      cssProperties: {
        pressed: this.pressed ? '1' : '0',
      },
    };
  }

  handleInput(data) {
    let pressed = data.event === 'press';
    if (pressed === this.pressed) return;
    this.pressed = pressed;
    if (pressed) {
      this.pins.A.state = 'connected';
      this.pins.B.state = 'connected';
      this.pins.A.net.updateState();
    } else {
      this.pins.A.state = 'floating';
      this.pins.B.state = 'floating';
      this.pins.A.net.updateState();
      this.pins.B.net.updateState();
    }
    this.notifyUpdate();
  }
}

// PoweredPart is the base class for parts that only work when both VCC and GND
// are connected. The user can change what is measured in the UI.
class PoweredPart extends Part {
  constructor(schematic, config, current) {
    super(schematic, config);
    this.pins.VCC = new Pin(config.id + '.VCC', this);
    this.pins.GND = new Pin(config.id + '.GND', this);
    this.values = config.values;
    this.powered = false;
    this.current = current;
    this.properties = {
      humanName: config.humanName,
      id: this.id,
      type: 'text',
    };
    this.power = {
      humanName: config.humanName,
      id: this.id,
      source: this.parentId(),
    };
    this.powerState.update(0);
    this.notifyUpdate();
  }

  notifyPinUpdate(pin) {
    if (pin === this.pins.VCC || pin === this.pins.GND) {
      let vcc = this.pins.VCC.net.getLevel();
      let gnd = this.pins.GND.net.getLevel();
      this.powered = vcc !== null && gnd !== null && vcc !== gnd;
      this.powerState.update(this.powered ? this.current : 0);
      this.updateOutputs();
      this.notifyUpdate();
    }
  }

  handleInput(data) {
    this.values = data.event.values;
    this.updateOutputs();
    this.notifyUpdate();
  }

  // Update the output pins after the power or the values changed.
  updateOutputs() {
  }

  getState() {
    return {
      id: this.id,
      properties: this.powered ? this.describe() : 'no power, connect both VCC and GND',
      power: this.powerState.getState(),
    };
  }
}

// AnalogSensor is the base class for parts of which the output is a voltage
// between VCC and GND.
class AnalogSensor extends PoweredPart {
  constructor(schematic, config, outputs = ['SIG']) {
    super(schematic, config, 0.0003);
    this.outputs = outputs;
    for (let name of outputs) {
      this.pins[name] = new Pin(config.id + '.' + name, this);
    }
  }

  updateOutputs() {
    let vcc = this.pins.VCC.net.getLevel();
    let gnd = this.pins.GND.net.getLevel();
    for (let name of this.outputs) {
      this.pins[name].setAnalog(this.powered ? gnd + (vcc - gnd) * this.getRatio(name) : null);
    }
  }

  getState() {
    let state = super.getState();
    if (this.powered) {
      let levels = this.outputs.map(name => (this.pins[name].level * 100).toFixed(1) + '%');
      state.properties += `, signal at ${levels.join(' and ')}`;
    }
    return state;
  }
}

// Potentiometer is a knob that can be turned to select a voltage.
class Potentiometer extends AnalogSensor {
  getRatio() {
    return this.values.position / 100;
  }

  describe() {
    return `${Math.round(this.values.position)}%`;
  }
}

// Photoresistor is a light sensor of which the signal goes up with more light.
// The values are typical for a GL5528 with a 10kΩ resistor to ground.
class Photoresistor extends AnalogSensor {
  getRatio() {
    let resistance = 14000 * Math.pow(this.values.light / 10, -0.7);
    return 10000 / (10000 + resistance);
  }

  describe() {
    return `${Math.round(this.values.light)} lux`;
  }
}

// Thermistor is a temperature sensor of which the signal goes up with the
// temperature. It is a 10kΩ NTC (B=3950) with a 10kΩ resistor to ground, which
// matches the defaults of tinygo.org/x/drivers/thermistor.
class Thermistor extends AnalogSensor {
  getRatio() {
    let kelvin = this.values.temperature + 273.15;
    let resistance = 10000 * Math.exp(3950 * (1/kelvin - 1/298.15));
    return 10000 / (10000 + resistance);
  }

  describe() {
    return `${this.values.temperature}°C`;
  }
}

// SoilMoisture is a capacitive soil moisture sensor. The signal goes down when
// the soil gets wetter. The levels are an estimate.
class SoilMoisture extends AnalogSensor {
  getRatio() {
    return 0.85 - this.values.moisture / 100 * 0.45;
  }

  describe() {
    return `${this.values.moisture}% moisture`;
  }
}

// Joystick has two analog outputs (higher to the right and to the top), and a
// button that connects SW to ground.
class Joystick extends AnalogSensor {
  constructor(schematic, config) {
    super(schematic, config, ['VRX', 'VRY']);
    this.pins.SW = new Pin(config.id + '.SW', this);
    this.pressed = false;
  }

  handleInput(data) {
    if (data.event === 'press' || data.event === 'release') {
      this.pressed = data.event === 'press';
      this.updateOutputs();
      this.notifyUpdate();
    } else {
      super.handleInput(data);
    }
  }

  updateOutputs() {
    super.updateOutputs();
    this.pins.SW.setState(this.powered && this.pressed ? 'low' : 'floating');
  }

  getRatio(name) {
    return (this.values[name === 'VRX' ? 'x' : 'y'] + 100) / 200;
  }

  describe() {
    return this.pressed ? 'pressed' : 'released';
  }

  getState() {
    return Object.assign(super.getState(), {
      cssProperties: {pressed: this.pressed ? '1' : '0'},
    });
  }
}

// PIR is a HC-SR501 motion sensor. The output stays high for a while after the
// last motion.
class PIR extends PoweredPart {
  constructor(schematic, config) {
    super(schematic, config, 0.000065);
    this.pins.OUT = new Pin(config.id + '.OUT', this);
    this.motion = false; // there is motion right now
    this.active = false; // the output is high
    this.timeout = null;
  }

  handleInput(data) {
    const holdTime = 3000; // milliseconds
    clearTimeout(this.timeout);
    this.motion = data.event === 'press';
    if (this.motion) {
      this.active = this.powered;
    } else {
      this.timeout = setTimeout(() => {
        this.active = false;
        this.updateOutputs();
        this.notifyUpdate();
      }, holdTime);
    }
    this.updateOutputs();
    this.notifyUpdate();
  }

  updateOutputs() {
    if (!this.powered) {
      this.active = false;
    }
    this.pins.OUT.setState(!this.powered ? 'floating' : this.active ? 'high' : 'low');
  }

  describe() {
    return this.active ? 'motion detected' : 'no motion, press the sensor to simulate it';
  }

  getState() {
    return Object.assign(super.getState(), {
      cssProperties: {active: this.active ? '1' : '0'},
    });
  }
}

// HCSR04 is an ultrasonic distance sensor. After a pulse on TRIG, it makes ECHO
// high for as long as the sound needs to get to the object and back.
class HCSR04 extends PoweredPart {
  constructor(schematic, config) {
    super(schematic, config, 0.015);
    this.pins.TRIG = new Pin(config.id + '.TRIG', this);
    this.pins.ECHO = new Pin(config.id + '.ECHO', this);
    this.triggered = false;
  }

  notifyPinUpdate(pin) {
    super.notifyPinUpdate(pin);
    if (pin === this.pins.TRIG) {
      let high = pin.net.isHigh();
      if (this.triggered && !high && this.powered) {
        const speedOfSound = 0.0343; // cm/µs
        this.pins.ECHO.sendPulse(this.values.distance * 2 / speedOfSound);
      }
      this.triggered = high;
    }
  }

  updateOutputs() {
    this.pins.ECHO.setState(this.powered ? 'low' : 'floating');
  }

  describe() {
    return `${this.values.distance} cm`;
  }
}

// I2CSensor is the base class for I2C devices with byte sized registers.
class I2CSensor extends PoweredPart {
  constructor(schematic, config, current) {
    super(schematic, config, current);
    this.pins.SCL = new Pin(config.id + '.SCL', this);
    this.pins.SDA = new Pin(config.id + '.SDA', this);
    this.i2c = new I2CBus();
    this.i2c.configureAsPeripheral(this.pins.SCL, this.pins.SDA);
    this.registers = new Uint8Array(256);
    this.register = 0; // current register
  }

  hasI2CAddress(address, bus) {
    return this.powered && address === this.getAddress() && this.pins.SDA.net === bus.sda.net;
  }

  transferI2C(w, r) {
    if (w.length > 0) {
      this.register = w[0];
      this.writeRegisters(w);
    }
    if (r.length > 0) {
      this.beforeRead();
      for (let i = 0; i < r.length; i++) {
        r[i] = this.registers[(this.register + i) & 0xff];
      }
    }
  }

  // Store a big endian 16-bit number.
  setInt16(register, value) {
    value = Math.max(-0x8000, Math.min(0x7fff, Math.round(value)));
    this.registers[register] = (value >> 8) & 0xff;
    this.registers[register+1] = value & 0xff;
  }
}

// BME280 is a temperature, humidity, and pressure sensor. Datasheet:
// https://www.bosch-sensortec.com/media/boschsensortec/downloads/datasheets/bst-bme280-ds002.pdf
class BME280 extends I2CSensor {
  // Calibration values of a typical chip. The programs use them to convert the
  // raw values, so we have to do the reverse.
  static calibration = {
    t: [27504, 26435, -1000],
    p: [36477, -10685, 3024, 2855, 140, -7, 15500, -14600, 6000],
    h: [75, 362, 0, 313, 50, 30],
  };

  constructor(schematic, config) {
    super(schematic, config, 0.0000036);
    let {t, p, h} = BME280.calibration;
    [...t, ...p].forEach((value, i) => {
      this.registers[0x88 + i*2] = value & 0xff;
      this.registers[0x89 + i*2] = (value >> 8) & 0xff;
    });
    this.registers[0xA1] = h[0];
    this.registers[0xE1] = h[1] & 0xff;
    this.registers[0xE2] = h[1] >> 8;
    this.registers[0xE3] = h[2];
    this.registers[0xE4] = h[3] >> 4;
    this.registers[0xE5] = (h[3] & 0xf) | ((h[4] & 0xf) << 4);
    this.registers[0xE6] = h[4] >> 4;
    this.registers[0xE7] = h[5];
    this.registers[0xD0] = 0x60; // chip ID
    this.reset();
  }

  getAddress() {
    return 0x76;
  }

  reset() {
    this.registers.fill(0, 0xF2, 0xF6);
    this.registers.set([0x80, 0, 0, 0x80, 0, 0, 0x80, 0], 0xF7);
  }

  writeRegisters(w) {
    // Multiple registers are written as pairs of an address and a value.
    for (let i = 0; i + 1 < w.length; i += 2) {
      if (w[i] === 0xE0 && w[i+1] === 0xB6) {
        this.reset();
      } else if (w[i] === 0xF2 || w[i] === 0xF4 || w[i] === 0xF5) {
        this.registers[w[i]] = w[i+1];
        let mode = this.registers[0xF4] & 0b11;
        if (w[i] === 0xF4 && (mode === 0b01 || mode === 0b10)) {
          // Forced mode, do one measurement and go back to sleep.
          this.measure();
          this.registers[0xF4] &= ~0b11;
        }
      }
    }
    this.notifyUpdate();
  }

  beforeRead() {
    if ((this.registers[0xF4] & 0b11) === 0b11) { // normal mode
      this.measure();
    }
  }

  // Calculate the raw values, using the formulas from section 8.1.
  measure() {
    let {t, p, h} = BME280.calibration;
    let {temperature, pressure, humidity} = this.values;

    // Find the raw value for which convert(raw) has the given value.
    let search = (bits, target, convert) => {
      let increasing = convert(2**bits - 1) > convert(0);
      let low = 0;
      let high = 2**bits - 1;
      while (low < high) {
        let middle = Math.floor((low + high) / 2);
        if ((convert(middle) < target) === increasing) {
          low = middle + 1;
        } else {
          high = middle;
        }
      }
      return low;
    };

    let fineTemperature = raw => {
      let a = raw/16384 - t[0]/1024;
      let b = raw/131072 - t[0]/8192;
      return a*t[1] + b*b*t[2];
    };
    let rawTemperature = search(20, temperature * 5120, fineTemperature);
    let fine = fineTemperature(rawTemperature);

    let rawPressure = search(20, pressure * 100, raw => {
      let a = fine/2 - 64000;
      let b = a*a*p[5]/32768 + a*p[4]*2;
      b = b/4 + p[3]*65536;
      a = (1 + (p[2]*a*a/524288 + p[1]*a)/524288/32768) * p[0];
      let result = (1048576 - raw - b/4096) * 6250 / a;
      return result + (p[8]*result*result/2147483648 + result*p[7]/32768 + p[6]) / 16;
    });

    let rawHumidity = search(16, humidity, raw => {
      let a = fine - 76800;
      let result = (raw - (h[3]*64 + h[4]/16384*a)) *
        (h[1]/65536 * (1 + h[5]/67108864*a * (1 + h[2]/67108864*a)));
      return result * (1 - h[0]*result/524288);
    });

    // Measurements with a sampling of zero are skipped.
    let control = this.registers[0xF4];
    if (!(control >> 2 & 0b111)) rawPressure = 0x80000;
    if (!(control >> 5)) rawTemperature = 0x80000;
    if (!(this.registers[0xF2] & 0b111)) rawHumidity = 0x8000;
    this.registers.set([
      rawPressure >> 12, rawPressure >> 4 & 0xff, rawPressure << 4 & 0xf0,
      rawTemperature >> 12, rawTemperature >> 4 & 0xff, rawTemperature << 4 & 0xf0,
      rawHumidity >> 8, rawHumidity & 0xff,
    ], 0xF7);
  }

  describe() {
    let {temperature, humidity, pressure} = this.values;
    return `${temperature}°C, ${humidity}% humidity, ${pressure} hPa`;
  }
}

// MPU6050 is an accelerometer and gyroscope. Register map:
// https://invensense.tdk.com/wp-content/uploads/2015/02/MPU-6000-Register-Map1.pdf
class MPU6050 extends I2CSensor {
  constructor(schematic, config) {
    super(schematic, config, 0.0039);
    this.pins.AD0 = new Pin(config.id + '.AD0', this, 'pulldown');
    // These pins can be connected, but aren't simulated.
    for (let name of ['XDA', 'XCL', 'INT']) {
      this.pins[name] = new Pin(config.id + '.' + name, this);
    }
    this.registers[0x75] = 0x68; // WHO_AM_I
    this.registers[0x6B] = 0x40; // PWR_MGMT_1, starts in sleep mode
    this.speed = {roll: 0, pitch: 0}; // degrees per second
    this.lastInput = 0;
  }

  getAddress() {
    return this.pins.AD0.net.isHigh() ? 0x69 : 0x68;
  }

  get sleeping() {
    return (this.registers[0x6B] & 0x40) !== 0;
  }

  handleInput(data) {
    // Moving the sliders also rotates the sensor.
    let now = performance.now();
    let elapsed = Math.max(now - this.lastInput, 10) / 1000;
    for (let axis of ['roll', 'pitch']) {
      this.speed[axis] = elapsed < 0.2 ? (data.event.values[axis] - this.values[axis]) / elapsed : 0;
    }
    this.lastInput = now;
    super.handleInput(data);
  }

  writeRegisters(w) {
    for (let i = 1; i < w.length; i++) {
      let register = (w[0] + i - 1) & 0xff;
      if (register === 0x6B && w[i] & 0x80) {
        // Device reset.
        this.registers.fill(0, 0, 0x75);
        this.registers[0x6B] = 0x40;
      } else if (register !== 0x75) {
        this.registers[register] = w[i];
      }
    }
    this.notifyUpdate();
  }

  beforeRead() {
    if (this.sleeping) {
      return;
    }
    let roll = this.values.roll / 180 * Math.PI;
    let pitch = this.values.pitch / 180 * Math.PI;
    let acceleration = [
      -Math.sin(pitch),
      Math.cos(pitch) * Math.sin(roll),
      Math.cos(pitch) * Math.cos(roll),
    ];
    let moving = performance.now() - this.lastInput < 100;
    let rotation = [
      moving ? this.speed.roll : 0,
      moving ? this.speed.pitch : 0,
      this.values.turn,
    ];
    // Real sensors always have some noise.
    let noise = () => (Math.random() - 0.5) * 60;
    let accelerationRange = 2 << (this.registers[0x1C] >> 3 & 0b11); // g
    let rotationRange = 250 << (this.registers[0x1B] >> 3 & 0b11); // °/s
    for (let i = 0; i < 3; i++) {
      this.setInt16(0x3B + i*2, acceleration[i] / accelerationRange * 0x8000 + noise());
      this.setInt16(0x43 + i*2, rotation[i] / rotationRange * 0x8000 + noise() / 4);
    }
    this.setInt16(0x41, (25 - 36.53) * 340); // 25°C
  }

  describe() {
    return `roll ${this.values.roll}°, pitch ${this.values.pitch}°` + (this.sleeping ? ', sleeping' : '');
  }
}

// LED is a regular monochromatic LED with two pins.
// This implementation has the special property that if a wire is not
// connected, it shows as "on". That's to simplify wiring of them.
class LED extends Part {
  constructor(schematic, config) {
    super(schematic, config);
    this.color = config.color;
    this.current = config.current;
    this.pins.anode = new Pin(config.id + '.anode', this);
    this.pins.cathode = new Pin(config.id + '.cathode', this);
    this.properties = {
      humanName: config.humanName,
      id: this.id,
      type: 'text',
    };
    this.power = {
      humanName: config.humanName,
      id: this.id,
      source: this.parentId(),
    }
    this.on = null;
    this.pwmPeriod = 0;
    this.pwmDutyCycle = 0;
    this.level = null; // whether it is on right now
    this.scanTimer = null; // set while the LED is part of a matrix
    this.turnedOn = NaN;
    this.onDuration = 0;
  }

  notifyPinUpdate() {
    // The LED input pins were changed, so the state _probably_ changed.
    this.updateState();
  }

  updateState() {
    let anodeConnected = this.pins.anode.isConnected();
    let cathodeConnected = this.pins.cathode.isConnected();
    let anode = anodeConnected ? this.pins.anode.net.isSource() : true;
    let cathode = cathodeConnected ? this.pins.cathode.net.isSink() : true;
    let on = (anode && cathode && (anodeConnected || cathodeConnected)) ? 1 : 0;
    let period = 0;
    let dutyCycle = 0;
    if (anode && this.pins.cathode.net.state === 'pwm') {
      // Cathode is connected to PWM output, so the LED is on when it is low.
      // TODO: the blinking is out of phase, the first part should be off.
      period = this.pins.cathode.net.extra.period;
      dutyCycle = 1-this.pins.cathode.net.extra.dutyCycle;
    } else if (cathode && this.pins.anode.net.state === 'pwm') {
      // Anode is connected to PWM output.
      period = this.pins.anode.net.extra.period;
      dutyCycle = this.pins.anode.net.extra.dutyCycle;
    }

    if (period !== 0) {
      // PWM
      this.level = null;
      this.#stopScan();
      if (period > 1000/30) {
        // Longer period, use animation.
        this.pwmPeriod = period;
        this.pwmDutyCycle = dutyCycle;
        this.on = 1;
      } else {
        // Shorter period, fade the LED.
        this.pwmPeriod = 0;
        this.on = dutyCycle;
      }
      // TODO: change power state together with the blinking?
      this.powerState.update(this.current * dutyCycle);
      this.notifyUpdate();
    } else if (on !== this.level) {
      this.level = on;
      this.pwmPeriod = 0;
      if (!this.#updateScan()) {
        this.#setBrightness(on);
      }
    }
  }

  #setBrightness(brightness, dutyCycle = brightness) {
    this.on = brightness;
    this.powerState.update(this.current * dutyCycle);
    this.notifyUpdate();
  }

  #stopScan() {
    clearTimeout(this.scanTimer);
    this.scanTimer = null;
  }

  // The rows of a LED matrix are turned on one by one, too fast to see. Show
  // the average brightness instead. Returns whether this LED is in a matrix.
  #updateScan() {
    const maxPeriod = 40; // milliseconds
    let now = this.schematic.time;
    if (!this.level) {
      this.onDuration = now - this.turnedOn;
      return this.scanTimer !== null;
    }
    let period = now - this.turnedOn;
    this.turnedOn = now;
    if (!(period > 0 && period < maxPeriod)) {
      this.#stopScan();
      return false;
    }
    // Eyes are more sensitive to small changes in the dark.
    let dutyCycle = this.onDuration / period;
    let brightness = Math.sqrt(dutyCycle);
    if (this.scanTimer === null || Math.abs(brightness - this.on) > 0.03) {
      this.#setBrightness(brightness, dutyCycle);
    }
    clearTimeout(this.scanTimer);
    this.scanTimer = setTimeout(() => {
      this.scanTimer = null;
      this.#setBrightness(this.level);
    }, maxPeriod * 2);
    return true;
  }

  getState() {
    let [r, g, b] = this.color;
    r = encodeSRGB(r * this.on / 255);
    g = encodeSRGB(g * this.on / 255);
    b = encodeSRGB(b * this.on / 255);
    let state = {
      id: this.id,
      cssProperties: colorProperties([r, g, b]),
      properties: this.on ? 'on' : 'off',
      power: this.powerState.getState(),
    };
    if (this.pwmPeriod) {
      state.cssBlink = {
        period: this.pwmPeriod,
        dutyCycle: this.pwmDutyCycle,
        cssPropertiesOff: colorProperties([0, 0, 0]),
      };
    }
    return state;
  }
}

// RGBLED is a typical common anode RGB LED, meaning that it has four wires of
// which one is connected to VCC and the other three can be set to low to turn
// them on.
class RGBLED extends Part {
  constructor(schematic, config) {
    super(schematic, config);
    this.pins.r = new Pin(config.id + '.r', this);
    this.pins.g = new Pin(config.id + '.g', this);
    this.pins.b = new Pin(config.id + '.b', this);
    this.channelCurrent = config.channelCurrent || [NaN, NaN, NaN];
    this.properties = {
      humanName: config.humanName,
      id: this.id,
      type: 'text',
    };
    this.power = {
      humanName: config.humanName,
      id: this.id,
      source: this.parentId(),
    };
  }

  notifyPinUpdate() {
    // The LED input pins were changed, so the state _probably_ changed.
    this.updateState();
  }

  updateState() {
    let r = this.pins.r.net.isSink() ? 255 : 0;
    let g = this.pins.g.net.isSink() ? 255 : 0;
    let b = this.pins.b.net.isSink() ? 255 : 0;
    if (r !== this.r || g !== this.g || b !== this.b) {
      this.r = r;
      this.g = g;
      this.b = b;
      this.powerState.update(r/255*this.channelCurrent[0] + g/255*this.channelCurrent[1] + b/255*this.channelCurrent[2]);
      this.notifyUpdate();
    }
  }

  getState() {
    let colorName = {
      '': 'off',
      'r': 'red',
      'g': 'green',
      'b': 'blue',
      'rg': 'yellow',
      'gb': 'aqua',
      'rb': 'fuchsia',
      'rgb': 'white',
    }[(this.r ? 'r' : '') + (this.g ? 'g' : '') + (this.b ? 'b' : '')];
    return {
      id: this.id,
      cssProperties: colorProperties([this.r, this.g, this.b]),
      properties: colorName,
      power: this.powerState.getState(),
    };
  }
}

// Buzzer is a passive piezo buzzer. It plays the frequency of the signal, a
// constant voltage makes no sound.
class Buzzer extends Part {
  constructor(schematic, config) {
    super(schematic, config);
    this.pins.SIG = new Pin(config.id + '.SIG', this);
    this.pins.GND = new Pin(config.id + '.GND', this);
    this.properties = {
      humanName: config.humanName,
      id: this.id,
      type: 'text',
    };
    this.frequency = 0;
    this.volume = 0;
    this.high = false;
    this.edges = []; // times at which the signal went high
    this.timeout = null;
    this.notifyUpdate();
  }

  notifyPinUpdate() {
    let net = this.pins.SIG.net;
    if (net.state === 'pwm') {
      this.edges = [];
      let {period, dutyCycle} = net.extra;
      // A square wave is the loudest with a duty cycle of 50%.
      this.play(period ? 1000 / period : 0, Math.sin(Math.PI * dutyCycle));
      return;
    }

    // Determine the frequency when a program switches the pin by itself.
    let high = net.isHigh();
    if (high === this.high) {
      if (!this.edges.length) {
        this.play(0, 0);
      }
      return;
    }
    this.high = high;
    if (!high) {
      return;
    }
    const window = 100; // milliseconds
    let now = this.schematic.time;
    this.edges = this.edges.filter(time => now - time < window);
    this.edges.push(now);
    if (this.edges.length > 2) {
      this.play((this.edges.length - 1) * 1000 / (now - this.edges[0]), 1);
    }
    clearTimeout(this.timeout);
    this.timeout = setTimeout(() => {
      this.edges = [];
      if (this.pins.SIG.net.state !== 'pwm') {
        this.play(0, 0);
      }
    }, window);
  }

  play(frequency, volume) {
    // Only play what humans can hear.
    if (frequency < 20 || frequency > 20000 || volume < 0.001 || !this.pins.GND.net.isLow()) {
      frequency = 0;
      volume = 0;
    }
    // Ignore small variations, so that the tone is stable.
    let same = this.edges.length && Math.abs(frequency - this.frequency) < this.frequency * 0.02;
    if ((frequency !== this.frequency && !same) || volume !== this.volume) {
      this.frequency = frequency;
      this.volume = volume;
      this.notifyUpdate();
    }
  }

  getState() {
    let status = this.frequency ? `playing ${Math.round(this.frequency)} Hz` : 'silent';
    if (!this.pins.GND.net.isLow()) {
      status = 'connect GND';
    }
    return {
      id: this.id,
      properties: status,
      cssProperties: {playing: this.frequency ? '1' : '0'},
      sound: {frequency: this.frequency, volume: this.volume},
    };
  }
}

// SSD1306 is a monochrome OLED screen of 128x64 pixels. Datasheet:
// https://cdn-shop.adafruit.com/datasheets/SSD1306.pdf
class SSD1306 extends I2CSensor {
  // Number of parameters of each command, see section 9.
  static parameters = {
    0x20: 1, 0x21: 2, 0x22: 2, 0x26: 6, 0x27: 6, 0x29: 5, 0x2A: 5, 0x81: 1,
    0x8D: 1, 0xA3: 2, 0xA8: 1, 0xD3: 1, 0xD5: 1, 0xD9: 1, 0xDA: 1, 0xDB: 1,
  };

  constructor(schematic, config) {
    super(schematic, config, 0.00001);
    this.width = config.width;
    this.height = config.height;
    this.reset();
  }

  getAddress() {
    return 0x3C;
  }

  reset() {
    this.memory = new Uint8Array(this.width * this.height / 8);
    this.command = []; // command that is being received
    this.received = false;
    this.on = false;
    this.allOn = false;
    this.inverse = false;
    this.contrast = 0x7F;
    this.flipX = false;
    this.flipY = false;
    this.startLine = 0;
    this.offset = 0;
    this.mode = 2; // page addressing mode
    this.columns = [0, this.width - 1];
    this.pages = [0, this.height/8 - 1];
    this.column = 0;
    this.page = 0;
  }

  updateOutputs() {
    if (!this.powered) {
      this.reset();
    }
  }

  transferI2C(w, r) {
    this.received = true;
    // Every message starts with a control byte, see section 8.1.5.2.
    for (let i = 0; i < w.length;) {
      let control = w[i++];
      let end = control & 0x80 ? i + 1 : w.length;
      for (; i < end && i < w.length; i++) {
        if (control & 0x40) {
          this.writeData(w[i]);
        } else {
          this.writeCommand(w[i]);
        }
      }
    }
    r.fill(this.on ? 0 : 0x40);
    this.updateCurrent();
    this.notifyUpdate();
  }

  writeCommand(byte) {
    this.command.push(byte);
    let [command, a, b] = this.command;
    if (this.command.length <= (SSD1306.parameters[command] || 0)) {
      return; // wait for the parameters
    }
    this.command = [];
    if (command < 0x10) {
      this.column = (this.column & 0xf0) | command;
    } else if (command < 0x20) {
      this.column = (this.column & 0x0f) | (command & 0x0f) << 4;
    } else if (command === 0x20) {
      this.mode = a & 0b11;
    } else if (command === 0x21) {
      this.columns = [a & 0x7f, b & 0x7f];
      this.column = this.columns[0];
    } else if (command === 0x22) {
      this.pages = [a & 0b111, b & 0b111];
      this.page = this.pages[0];
    } else if (command >= 0x40 && command < 0x80) {
      this.startLine = command & 0x3f;
    } else if (command === 0x81) {
      this.contrast = a;
    } else if (command === 0xA0 || command === 0xA1) {
      this.flipX = command === 0xA0;
    } else if (command === 0xA4 || command === 0xA5) {
      this.allOn = command === 0xA5;
    } else if (command === 0xA6 || command === 0xA7) {
      this.inverse = command === 0xA7;
    } else if (command === 0xAE || command === 0xAF) {
      this.on = command === 0xAF;
    } else if (command >= 0xB0 && command < 0xB8) {
      this.page = command & 0b111;
    } else if (command >= 0xC0 && command < 0xD0) {
      this.flipY = !(command & 0x08);
    } else if (command === 0xD3) {
      this.offset = a & 0x3f;
    }
  }

  writeData(byte) {
    this.memory[this.page * this.width + this.column] = byte;
    let next = (value, [start, end], size) => value === end ? start : (value + 1) % size;
    if (this.mode === 2) { // page addressing mode, stays on the same page
      this.column = (this.column + 1) % this.width;
    } else if (this.mode === 1) { // vertical addressing mode
      this.page = next(this.page, this.pages, 8);
      if (this.page === this.pages[0]) {
        this.column = next(this.column, this.columns, this.width);
      }
    } else { // horizontal addressing mode
      this.column = next(this.column, this.columns, this.width);
      if (this.column === this.columns[0]) {
        this.page = next(this.page, this.pages, 8);
      }
    }
  }

  isPixelOn(x, y) {
    if (!this.on) {
      return false;
    }
    if (this.allOn) {
      return true;
    }
    // Most modules are mounted in such a way that both directions need to be
    // flipped by the program.
    let column = this.flipX ? this.width - 1 - x : x;
    let row = this.flipY ? this.height - 1 - y : y;
    row = (row + this.startLine + this.offset) % this.height;
    let bit = this.memory[(row >> 3) * this.width + column] >> (row & 7) & 1;
    return (bit === 1) !== this.inverse;
  }

  // A screen that is fully on uses about 20mA.
  updateCurrent() {
    let pixels = 0;
    for (let byte of this.memory) {
      for (; byte; byte &= byte - 1) {
        pixels++;
      }
    }
    let part = pixels / (this.width * this.height);
    if (this.inverse) part = 1 - part;
    if (this.allOn) part = 1;
    this.powerState.update(this.on ? 0.002 + 0.018 * part * (0.3 + 0.7 * this.contrast / 255) : 0.00001);
  }

  describe() {
    if (!this.received) {
      return 'no data received yet, the I2C address is 0x3C';
    }
    return this.on ? 'on' : 'off';
  }

  getState() {
    let image = new Uint8ClampedArray(this.width * this.height * 4);
    let brightness = 0.45 + 0.55 * this.contrast / 255;
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        let color = this.isPixelOn(x, y) ? [205 * brightness, 240 * brightness, 255 * brightness] : [4, 6, 10];
        image.set([...color, 255], (y * this.width + x) * 4);
      }
    }
    return Object.assign(super.getState(), {canvas: image});
  }
}

// L9110 is a board with two L9110S chips, that can each control a motor.
// Datasheet: https://www.elecrow.com/download/datasheet-l9110.pdf
class L9110 extends PoweredPart {
  // Every output follows an input.
  static outputs = {'OA1': 'A-IA', 'OA2': 'A-IB', 'OB1': 'B-IA', 'OB2': 'B-IB'};

  constructor(schematic, config) {
    super(schematic, config, 0.0005);
    for (let [output, input] of Object.entries(L9110.outputs)) {
      this.pins[output] = new Pin(config.id + '.' + output, this);
      this.pins[input] = new Pin(config.id + '.' + input, this);
    }
  }

  notifyPinUpdate(pin) {
    super.notifyPinUpdate(pin);
    if (Object.values(L9110.outputs).some(input => this.pins[input] === pin)) {
      this.updateOutputs();
    }
  }

  updateOutputs() {
    for (let [output, input] of Object.entries(L9110.outputs)) {
      let pin = this.pins[output];
      let net = this.pins[input].net;
      if (!this.powered) {
        pin.setState('floating');
      } else if (net.state === 'pwm') {
        pin.setState('pwm', 'pwm');
        pin.setPWM(net.extra.period, net.extra.dutyCycle);
      } else {
        pin.setState(net.isHigh() ? 'high' : 'low');
      }
    }
  }

  describe() {
    return 'on';
  }
}

// Load is the base class for parts with two wires that need more power than a
// microcontroller pin can provide.
class Load extends Part {
  constructor(schematic, config, current) {
    super(schematic, config);
    this.pins.A = new Pin(config.id + '.A', this);
    this.pins.B = new Pin(config.id + '.B', this);
    this.current = current;
    this.voltage = 0; // between -1 and 1
    this.weak = false; // connected to a microcontroller pin
    this.properties = {
      humanName: config.humanName,
      id: this.id,
      type: 'text',
    };
    this.power = {
      humanName: config.humanName,
      id: this.id,
      source: this.parentId(),
    };
    this.powerState.update(0);
    this.notifyUpdate();
  }

  notifyPinUpdate() {
    let a = this.pins.A.net;
    let b = this.pins.B.net;
    let connected = a.getLevel() !== null && b.getLevel() !== null;
    this.weak = a.isDrivenByMCU() || b.isDrivenByMCU();
    this.voltage = connected && !this.weak ? a.getLevel() - b.getLevel() : 0;
    this.powerState.update(Math.abs(this.voltage) * this.current);
    this.notifyUpdate();
  }

  getState() {
    return {
      id: this.id,
      properties: this.weak ? "a microcontroller pin can't power this, use a driver or relay" : this.describe(),
      power: this.powerState.getState(),
    };
  }
}

// Motor is a yellow "TT" motor with a gearbox. The speed is an estimate for 5V.
class Motor extends Load {
  constructor(schematic, config) {
    super(schematic, config, 0.15);
  }

  get rpm() {
    // Friction stops the motor if there isn't enough power.
    return Math.abs(this.voltage) < 0.2 ? 0 : this.voltage * 180;
  }

  describe() {
    if (!this.rpm) {
      return this.voltage ? 'not enough power to turn' : 'stopped';
    }
    return `turning ${this.rpm > 0 ? 'clockwise' : 'counterclockwise'}, ${Math.round(Math.abs(this.rpm))} rpm`;
  }

  getState() {
    return Object.assign(super.getState(), {spin: this.rpm / 60});
  }
}

// Lamp is a small light bulb.
class Lamp extends Load {
  constructor(schematic, config) {
    super(schematic, config, 0.2);
  }

  describe() {
    return this.voltage ? `on, ${Math.round(Math.abs(this.voltage) * 100)}%` : 'off';
  }

  getState() {
    return Object.assign(super.getState(), {
      cssProperties: {brightness: Math.abs(this.voltage).toFixed(3)},
    });
  }
}

// Relay is a switch that is controlled by the IN pin. COM is connected to NO
// when it is on, and to NC when it is off.
class Relay extends PoweredPart {
  constructor(schematic, config) {
    super(schematic, config, 0.002);
    for (let name of ['IN', 'COM', 'NO', 'NC']) {
      this.pins[name] = new Pin(config.id + '.' + name, this);
    }
    this.on = false;
    this.connect('NC', 'NO');
  }

  notifyPinUpdate(pin) {
    super.notifyPinUpdate(pin);
    if (pin === this.pins.IN) {
      this.updateOutputs();
    }
  }

  updateOutputs() {
    let on = this.powered && this.pins.IN.net.getLevel() > 0.5;
    if (on !== this.on) {
      this.on = on;
      this.connect(on ? 'NO' : 'NC', on ? 'NC' : 'NO');
      for (let name of ['COM', 'NO', 'NC']) {
        this.pins[name].net.updateState();
      }
      this.powerState.update(on ? 0.072 : this.powered ? this.current : 0);
      this.notifyUpdate();
    }
  }

  connect(name, other) {
    this.pins[other].state = 'floating';
    this.pins[name].state = 'connected';
    this.pins[name].connected = this.pins.COM;
    this.pins.COM.state = 'connected';
    this.pins.COM.connected = this.pins[name];
  }

  describe() {
    return this.on ? 'on, COM is connected to NO' : 'off, COM is connected to NC';
  }

  getState() {
    return Object.assign(super.getState(), {
      cssProperties: {active: this.on ? '1' : '0', powered: this.powered ? '1' : '0'},
    });
  }
}

// Stepper is a 28BYJ-48 stepper motor with a ULN2003 driver board. Datasheet:
// https://components101.com/sites/default/files/component_datasheet/28byj48-step-motor-datasheet.pdf
class Stepper extends PoweredPart {
  constructor(schematic, config) {
    super(schematic, config, 0.001);
    this.inputs = [1, 2, 3, 4].map(i => this.pins['IN' + i] = new Pin(config.id + '.IN' + i, this));
    this.coils = [false, false, false, false];
    this.changed = 0;  // when the coils changed
    this.position = 0; // of the magnetic field, a full step is 90 degrees
    this.missed = 0;   // number of changes since the last movement
    this.timeout = null;
  }

  notifyPinUpdate(pin) {
    super.notifyPinUpdate(pin);
    if (this.inputs.includes(pin)) {
      this.updateOutputs();
    }
  }

  updateOutputs() {
    let coils = this.inputs.map(pin => this.powered && pin.net.isHigh());
    if (coils.every((on, i) => on === this.coils[i])) {
      return;
    }
    this.move(this.schematic.time - this.changed);
    this.coils = coils;
    this.changed = this.schematic.time;
    this.missed++;
    clearTimeout(this.timeout);
    this.timeout = setTimeout(() => this.move(Infinity), 20);
    this.powerState.update(this.powered ? this.current + coils.filter(on => on).length * 0.1 : 0);
    this.notifyUpdate();
  }

  // Turn to where the coils pull, after they have been on for this long.
  move(milliseconds) {
    let [a, b, c, d] = this.coils.map(Number);
    let x = a - c;
    let y = b - d;
    if (!x && !y) {
      return; // off, or the coils work against each other
    }
    let difference = Math.atan2(y, x) / Math.PI * 180 - this.position;
    difference -= Math.round(difference / 360) * 360;
    // It can't choose a direction if the field is reversed, and it needs around
    // 1ms for a full step.
    if (Math.abs(difference) < 1 || Math.abs(difference) > 179 || milliseconds < Math.abs(difference) / 90) {
      return;
    }
    this.position += difference;
    this.missed = 0;
    this.notifyUpdate();
  }

  get rotation() {
    const stepsPerRotation = 2048;
    return this.position / 90 / stepsPerRotation * 360;
  }

  describe() {
    if (this.missed > 24) {
      return "can't turn, slow down or change the order of the IN pins";
    }
    return `rotation ${this.rotation.toFixed(1)}°`;
  }

  getState() {
    let cssProperties = {rotation: `${this.rotation}deg`};
    this.coils.forEach((on, i) => cssProperties['coil' + (i+1)] = on ? '1' : '0');
    return Object.assign(super.getState(), {cssProperties});
  }
}

// LIS3DH accelerometer from ST.
// https://cdn-shop.adafruit.com/datasheets/LIS3DH.pdf
// https://cdn-shop.adafruit.com/datasheets/LIS3DHappnote.pdf
class LIS3DH extends Part {
  constructor(schematic, config) {
    super(schematic, config);
    this.pins.scl = new Pin(config.id + '.scl', this);
    this.pins.sda = new Pin(config.id + '.sda', this);
    this.pins.sa0 = new Pin(config.id + '.sa0', this, 'pullup');
    this.axisMap = config.axisMap;
    this.i2c = new I2CBus();
    this.i2c.configureAsPeripheral(this.pins.scl, this.pins.sda);
    this.i2cRegister = 0;
    this.i2cData = new Uint8Array(118);
    this.i2cData[0x0F] = 0x33; // WHO_AM_I
    this.i2cData[0x20] = 0x07; // CTRL_REG1

    this.setPosition([0, 0, 1]);

    this.properties = {
      humanName: config.humanName,
      id: this.id,
      type: 'text',
    };
    this.status = '';

    this.lastUpdate = null;

    this.power = {
      id: this.id,
      humanName: config.humanName,
      source: this.parentId(),
    };
    this.accel = null;
    this.onRegisterUpdate();
  }

  setPosition(accel) {
    // Number (1-3) indicates the axis starting from 1, the sign of the number
    // indicates whether it should be flipped.
    let enabledAxes = this.i2cData[0x20] & 0b111;
    let axisMap = this.axisMap || [1, 2, 3];
    if (enabledAxes & 0b001)
      this.x = accel[Math.abs(axisMap[0])-1] * Math.sign(axisMap[0]);
    if (enabledAxes & 0b010)
      this.y = accel[Math.abs(axisMap[1])-1] * Math.sign(axisMap[1]);
    if (enabledAxes & 0b100)
      this.z = accel[Math.abs(axisMap[2])-1] * Math.sign(axisMap[2]);
  }

  handleInput(data) {
    this.setPosition(data.event.accel);
  }

  getState() {
    return {
      id: this.id,
      properties: this.status,
      power: this.powerState.getState(),
      accelFrequency: this.odr,
    };
  }

  onRegisterUpdate() {
    // Note: this doesn't include high-resolution mode.
    let odr = this.i2cData[0x20] >> 4; // CTRL_REG1
    let lp = this.i2cData[0x20] & (1 << 3);
    let enabledAxes = this.i2cData[0x20] & 0b111;
    let microamps = 0.5; // chip starts up in power-down mode (0.5µA)
    this.status = '(out of spec)';
    this.odr = 0; // zero means 'not updating'
    if (odr === 0b0000) { // power down
      this.status = 'Power down mode';
    } else if (odr === 0b0001) { // 1Hz
      this.status = lp ? 'Low power mode 1Hz' : 'Normal mode 1Hz';
      this.odr = 1;
      microamps = 2;
    } else if (odr === 0b0010) { // 10Hz
      this.status = lp ? 'Low power mode 10Hz' : 'Normal mode 10Hz';
      this.odr = 10;
      microamps = lp ? 3 : 4;
    } else if (odr === 0b0011) { // 25Hz
      this.status = lp ? 'Low power mode 25Hz' : 'Normal mode 25Hz';
      this.odr = 25;
      microamps = lp ? 4 : 6;
    } else if (odr === 0b0100) { // 50Hz
      this.status = lp ? 'Low power mode 50Hz' : 'Normal mode 50Hz';
      this.odr = 50;
      microamps = lp ? 6 : 11;
    } else if (odr === 0b0101) { // 100Hz
      this.status = lp ? 'Low power mode 100Hz' : 'Normal mode 100Hz';
      this.odr = 100;
      microamps = lp ? 10 : 20;
    } else if (odr === 0b0110) { // 200Hz
      this.status = lp ? 'Low power mode 200Hz' : 'Normal mode 200Hz';
      this.odr = 200;
      microamps = lp ? 18 : 38;
    } else if (odr === 0b0111) { // 400Hz
      this.status = lp ? 'Low power mode 400Hz' : 'Normal mode 400Hz';
      this.odr = 400;
      microamps = lp ? 36 : 73;
    } else if (odr === 0b1000) { // 1620Hz
      // The datasheet is inconsistent here. One place says 1620Hz, another 1600Hz.
      this.status = 'Low power mode 1620Hz';
      this.odr = 1620;
      microamps = 100;
    } else if (odr === 0b1001) { // 1344Hz or 5376Hz
      // The datasheet is inconsistent here as well, for both frequencies.
      this.status = lp ? 'Low power mode 5376Hz' : 'Normal mode 1344Hz';
      this.odr = lp ? 5376 : 1344;
      microamps = 185;
    }
    if (microamps > 0.5) {
      // For any enabled state, also show the enabled axes.
      let axes = [];
      if (enabledAxes === 0) {
        this.status += ', no axes enabled';
      } else {
        if (enabledAxes & 0b001) axes.push('X');
        if (enabledAxes & 0b010) axes.push('Y');
        if (enabledAxes & 0b100) axes.push('Z');
        this.status += `, enabled axes ${axes.join(', ')}`;
      }
    }
    this.powerState.update(microamps / 1000_000);
    this.notifyUpdate();
  }

  updateRegisters() {
    if (this.odr !== 0) {
      let now = performance.now();
      let updatesSinceStart = Math.floor(((now / 1000) * this.odr));
      let calculatedLastUpdate = updatesSinceStart / this.odr;
      if (calculatedLastUpdate !== this.lastUpdate) {
        this.lastUpdate = calculatedLastUpdate;
        let fs = (this.i2cData[0x23] >> 4) & 0b11; // CTRL_REG4 FS0 and FS1
        let fullScale = 2 << fs; // 2G..16G
        let enabledAxes = this.i2cData[0x20] & 0b111; // CTRL_REG1
        // Adding random noise with an average deviation of 50. I did some
        // measuring with a real chip (default 2g scale), and the noise had a
        // standard deviation of around 60 for X and Y (which were around zero)
        // and around 100 for the Z axis (which was around 16384). Here we'll
        // simplify things and just add random noise around 50, which should be
        // good enough. (Also divide by 64 because there are 6 more bits in the
        // output than the ADC provides).
        let noise = 50 / 64;
        if (enabledAxes & 0b001) { // X
          let x = simulateADC(this.x / fullScale, 10, noise) << 6;
          this.i2cData[0x28] = (x >> 0) & 0xff;
          this.i2cData[0x29] = (x >> 8) & 0xff;
        }
        if (enabledAxes & 0b010) { // Y
          let y = simulateADC(this.y / fullScale, 10, noise) << 6;
          this.i2cData[0x2A] = (y >> 0) & 0xff;
          this.i2cData[0x2B] = (y >> 8) & 0xff;
        }
        if (enabledAxes & 0b100) { // Z
          let z = simulateADC(this.z / fullScale, 10, noise) << 6;
          this.i2cData[0x2C] = (z >> 0) & 0xff;
          this.i2cData[0x2D] = (z >> 8) & 0xff;
        }
      }
    }
  }

  hasI2CAddress(address) {
    if (address == 0x18) {
      return this.pins.sa0.net.isLow();
    }
    if (address == 0x19) {
      return this.pins.sa0.net.isHigh();
    }
    return false;
  }

  transferI2C(w, r) {
    if (w.length > 0) {
      // The first written byte is the register to start reading/writing.
      this.i2cRegister = w[0];

      // Write data to the register.
      if (w.length > 1) {
        if (this.i2cRegister & 0x80) {
          // autoincrement
          this.i2cData.set(w.subarray(1), this.i2cRegister & 0x7f);
          this.i2cRegister += w.length - 1;
        } else {
          // non-autoincrement
          this.i2cData[this.i2cRegister] = w[w.length - 1];
        }
        this.onRegisterUpdate();
        this.updateRegisters();
      }
    }

    // If the read buffer is non-zero, read the given registers from the current
    // register number.
    if (r.length > 0) {
      // Update registers first if needed.
      this.updateRegisters();

      if (this.i2cRegister & 0x80) {
        // autoincrement
        let register = this.i2cRegister & 0x7f;
        r.set(this.i2cData.subarray(register, (register & 0x7f) + r.length));
        this.i2cRegister += r.length;
      } else {
        // non autoincrement
        r.fill(this.i2cData[this.i2cRegister]);
      }
    }
  }
}

// E-paper display by WaveShare.
// https://www.waveshare.com/w/upload/e/e6/2.13inch_e-Paper_Datasheet.pdf
class EPD2IN13 extends Part {
  constructor(schematic, config) {
    super(schematic, config);
    this.width = config.width;
    this.height = config.height;
    this.pins.sck = new Pin(config.id + '.sck', this);
    this.pins.sdi = new Pin(config.id + '.sdi', this);
    this.pins.cs = new Pin(config.id + '.cs', this);
    this.pins.dc = new Pin(config.id + '.dc', this);
    this.pins.rst = new Pin(config.id + '.rst', this);
    this.pins.busy = new Pin(config.id + '.busy', this, 'low');
    this.bus = new SPIBus();
    this.bus.configureAsPeripheral(this.pins.sck, null, this.pins.sdi);

    // Initialize buffer to 0xff (white).
    this.buffer = new Uint8Array(this.bufferWidth * Math.ceil(this.height / 8));
    for (let i=0; i<this.buffer.length; i++) {
      this.buffer[i] = 255;
    }
    this.command = null; // last command that was issued
    this.dataBuf = []; // bytes since last command
    this.addressX = 0;
    this.addressY = 0;
  }

  // The buffer width is a bit bigger than the real display width.
  get bufferWidth() {
    return Math.ceil(this.width / 8) * 8;
  }

  transferSPI(sck, w) {
    if (!this.pins.cs.net.isLow()) {
      return;
    }
    if (this.pins.dc.net.isHigh()) {
      // data
      if (this.dataBuf !== null) {
        this.dataBuf.push(w);
      }
      if (this.command === 0x24) {
        // Write RAM
        this.buffer[this.addressX + this.addressY * Math.ceil(this.bufferWidth/8)] = w;
        this.addressX++;
      } else if (this.command === 0x44) {
        // Specify the start/end positions of the window address in the Y
        // direction by an address unit
      } else if (this.command === 0x4e) {
        // Set RAM X address counter.
        this.addressX = decodeLittleEndian(this.dataBuf);
      } else if (this.command === 0x4f) {
        // Set RAM Y address counter.
        this.addressY = decodeLittleEndian(this.dataBuf);
      }
    } else {
      // command
      this.command = w;
      if (this.command === 0x20) {
        // Activate display update sequence.
        this.notifyUpdate();
      } else if (this.command === 0x24) {
        // Do not buffer the "Write RAM" command.
      } else {
        this.dataBuf = [];
      }
    }
    return 0;
  }

  getState() {
    // Create a new image buffer to be drawn in the UI.
    let imageData = new Uint8ClampedArray(this.width * this.height * 4);
    for (let x=0; x<this.width; x++) {
      for (let y=0; y<this.height; y++) {
        let byteIndex = Math.floor((x + y*this.bufferWidth) / 8);
        let whiteSet = this.buffer[byteIndex] & (0x80 >> x%8);
        let index = 4 * (y*this.width + x);
        if (whiteSet) {
          imageData[index+0] = 255; // R
          imageData[index+1] = 255; // G
          imageData[index+2] = 255; // B
        } else {
          imageData[index+0] = 0; // R
          imageData[index+1] = 0; // G
          imageData[index+2] = 0; // B
        }
        imageData[index+3] = 255; // A
      }
    }

    // Send the resulting image.
    return {
      id: this.id,
      canvas: imageData,
    };
  }
}

// ST7789 is a display controller for LCD screens up to 240x320 pixels.
// Datasheet:
// https://www.newhavendisplay.com/appnotes/datasheets/LCDs/ST7789V.pdf
class ST7789 extends Part {
  constructor(schematic, config) {
    super(schematic, config);
    this.width = config.width;
    this.height = config.height;
    this.pins.sck = new Pin(config.id + '.sck', this);
    this.pins.sdi = new Pin(config.id + '.sdi', this);
    this.pins.cs = new Pin(config.id + '.cs', this);
    this.pins.dc = new Pin(config.id + '.dc', this);
    this.pins.reset = new Pin(config.id + '.reset', this);
    this.spi = new SPIBus();
    this.spi.configureAsPeripheral(this.pins.sck, null, this.pins.sdi);

    this.imageData = new Uint8ClampedArray(this.width * this.height * 4);
    this.inReset = false;
    this.command = 0x00; // nop
    this.dataBuf = null;
    this.softwareReset();

    this.power = {
      id: this.id,
      humanName: config.humanName,
      source: this.parentId(),
    };

    this.current = NaN;
    this.updateState();
  }

  notifyPinUpdate(pin) {
    if (this.pins.reset.net.isLow() != this.inReset) {
      this.inReset = this.pins.reset.net.isLow();
      if (this.inReset) {
        this.softwareReset();
        this.updateState();
        this.notifyUpdate();
      }
    }
  }

  // Reset all registers to their default state.
  softwareReset() {
    this.xs = 0;
    this.xe = 0xef; // note: depends on MV value
    this.ys = 0;
    this.ye = 0x13f; // note: depends on MV value
    this.inverse = false; // display inversion off
    this.madctl = 0 // not sure what the default is
    this.sleeping = true;

    // Give these a sensible default value. Will be updated with the RAMWR
    // command.
    this.x = 0;
    this.y = 0;
    this.dataByte = null;
  }

  // Handle an incoming SPI byte.
  transferSPI(sck, w) {
    if (this.pins.cs.isConnected() && !this.pins.cs.net.isLow()) {
      return;
    }
    if (this.pins.dc.net.isHigh()) {
      // data
      if (this.dataBuf !== null) {
        this.dataBuf.push(w);
      }
      if (this.command == 0x2a && this.dataBuf.length == 4) {
        // CASET: column address set
        this.xs = (this.dataBuf[0] << 8) + this.dataBuf[1];
        this.xe = (this.dataBuf[2] << 8) + this.dataBuf[3];
        if (this.xs > this.xe) {
          console.warn('st7789: xs must be smaller than or equal to xe');
        }
      } else if (this.command == 0x2b && this.dataBuf.length == 4) {
        // RASET: row address set
        this.ys = (this.dataBuf[0] << 8) + this.dataBuf[1];
        this.ye = (this.dataBuf[2] << 8) + this.dataBuf[3];
        if (this.ys > this.ye) {
          console.warn('st7789: ys must be smaller than or equal to ye');
        }
      } else if (this.command == 0x2c) {
        // RAMWR: memory write
        if (this.dataByte === null) {
          // First byte received. Record this byte for later use.
          this.dataByte = w;
        } else {
          // Second byte received.
          let word = (this.dataByte << 8) + w;
          this.dataByte = null;

          // Determine RAM location of the pixel.
          let x = this.x;
          let y = this.y;
          if (this.madctl & (1<<5)) { // MV
            [x, y] = [y, x];
          }
          if (this.madctl & (1<<6)) { // MX
            x = 239 - x;
          }
          if (this.madctl & (1<<7)) { // MY
            y = 319 - y;
          }

          // Draw the pixel.
          if (x >= 0 && y >= 0 && x < this.width && y < this.height) {
            // TODO: just write to a memory buffer and only create the image
            // data in this.getState.
            let red = Math.round((word >> 11) * 255 / 31);
            let green = Math.round(((word >> 5) & 63) * 255 / 63);
            let blue = Math.round((word & 31) * 255 / 31);
            let index = 4 * (y*this.width + x);
            this.imageData[index+0] = red;
            this.imageData[index+1] = green;
            this.imageData[index+2] = blue;
            this.imageData[index+3] = 0xff; // alpha channel
            this.notifyUpdate();
          }

          // Increment row/column address.
          this.x += 1;
          if (this.x > this.xe) {
            this.x = this.xs;
            this.y += 1;
          }
          if (this.y > this.ye) {
            this.y = this.ys;
          }
        }
      } else if (this.command == 0x36 && this.dataBuf.length == 1) {
        // MADCTL: memory data access control
        // Controls how the display is updated, and allows rotating it.
        this.madctl = this.dataBuf[0];
      } else if (this.command == 0x3a && this.dataBuf.length == 1) {
        // COLMOD: color format
        if (this.dataBuf[0] != 0x55) {
          // Only the 16-bit interface is currently supported.
          console.warn('st7789: unknown COLMOD value:', this.dataBuf[0]);
        }
      }
    } else {
      this.command = w;
      this.dataBuf = null;
      if (w == 0x01) {
        // SWRESET: re-initialize all registers
        this.softwareReset();
      } else if (w == 0x11) {
        // SLPOUT: update sleep state
        this.sleeping = false;
        this.updateState();
      } else if (w == 0x13) {
        // NORON: normal display mode on
        // Sets the display to normal mode (as opposed to partial mode).
        // Defaults to on, so nothing to do here.
      } else if (w == 0x20) {
        // INVOFF: display inversion off
        this.inverse = false;
      } else if (w == 0x21) {
        // INVON: display inversion on
        this.inverse = true;
      } else if (w == 0x29) {
        // DISPON: display on
        // The default is to disable the display, this command enables it.
        // Ignore it, it's not super important in simulation (but should
        // eventually be implemented by blanking the display when off).
      } else if (w == 0x2a || w == 0x2b) {
        // CASET: column address set
        // RASET: row address set
        this.dataBuf = [];
      } else if (w == 0x2c) {
        // RAMWR: memory write
        this.x = this.xs;
        this.y = this.ys;
        this.dataByte = null;
      } else if (w == 0x3a) {
        // COLMOD: interface pixel format
        this.dataBuf = [];
      } else if (w == 0x36) {
        // MADCTL: memory data access control
        // It can be used to rotate/swap the display (see 8.12 Address Control
        // in the PDF), but has not yet been implemented.
        this.dataBuf = [];
      } else if (w === 0xb2) {
        // PORCTRL: porch setting
        // Can probably be ignored.
      } else if (w === 0xc6) {
        // FRCTRL2: frame rate control
        // Can definitely be ignored, since we use the system's frame rate.
      } else {
        // unknown command
        console.log('st7789: unknown command:', w);
      }
    }
    return 0;
  }

  updateState() {
    let current = this.sleeping ? 0.000020 : 0.006; // values come from the datasheet
    if (current !== this.current) {
      this.powerState.update(current);
      this.notifyUpdate();
    }
  }

  getState() {
    // Send the image data.
    return {
      id: this.id,
      canvas: this.imageData,
      power: this.powerState.getState(),
    };
  }
}

// Emulate a typical WS2812 LED strip that uses the GRB color order.
class WS2812 extends Part {
  constructor(schematic, config) {
    super(schematic, config);
    this.pins.din = new Pin(config.id + '.din', this);
    this.pins.dout = new Pin(config.id + '.dout', this, 'low');
    this.pins.din.mode = 'ws2812-din';
    this.length = config.length;
    this.channelCurrent = config.channelCurrent || [0.011, 0.011, 0.011]; // measured values
    this.data = new Uint8Array(this.length * 3);
    this.properties = {
      humanName: config.humanName,
      id: this.id,
      type: 'ledstrip',
      colors: [
        {
          title: 'red',
          color: 'red',
        },
        {
          title: 'green',
          color: 'green',
        },
        {
          title: 'blue',
          color: 'blue',
        },
      ],
      length: this.length,
    };
    this.power = {
      humanName: config.humanName,
      id: this.id,
      source: this.parentId(),
    }
    this.updateState();
  }

  writeWS2812(buf) {
    if (buf.length <= this.data.length) {
      this.data.set(buf);
    } else {
      this.data.set(buf.subarray(0, this.data.length));
      this.pins.dout.writeWS2812(buf.subarray(this.data.length));
    }
    this.updateState();
  }

  updateState() {
    if (!this.updateTimeout) {
      this.updateTimeout = setTimeout(() => {
        this.updateTimeout = 0;
        this.updateStateNow();
        this.notifyUpdate();
      }, 0);
    }
  }

  updateStateNow() {
    // Calculate the buffer of RGB values to send to the UI.
    this.colorProperties = [];
    this.propertyData = [];
    let current = this.length * 0.0006; // quiescent current (measured 0.6mA)
    for (let i=0; i < this.length; i++) {
      // Extract data from the array. Note that the data is in GRB order, at
      // least on most chips. TODO: make this configurable.
      // The data is in reverse order, so in this case the order is BRG instead
      // of GRB.
      let r = this.data[i*3+1];
      let g = this.data[i*3+2];
      let b = this.data[i*3+0];
      this.propertyData.push([r, g, b]);

      // Current consumed by the LEDs.
      current += r/255*this.channelCurrent[0] + g/255*this.channelCurrent[1] + b/255*this.channelCurrent[2];

      // Do a gamma correction. The LEDs are in linear color space, while the
      // web uses the sRGB color space (with gamma=~2.2).
      // Without any gamma correction, the LEDs would look way too dark.
      r = encodeSRGB(r / 255);
      g = encodeSRGB(g / 255);
      b = encodeSRGB(b / 255);

      this.colorProperties.push(colorProperties([r, g, b]));
    }

    this.powerState.update(current);
  }

  getState() {
    // Send the resulting data.
    return {
      id: this.id,
      ledstrip: this.colorProperties,
      properties: this.propertyData,
      power: this.powerState.getState(),
    };
  }
}

// Simulate a servo, as commonly used in hobby R/C cars for example.
class Servo extends Part {
  constructor(schematic, config) {
    super(schematic, config);
    this.pins.control = new Pin(config.id + '.control', this);
    this.properties = {
      humanName: config.humanName,
      id: this.id,
      type: 'text',
    };
    this.power = {
      humanName: config.humanName,
      id: this.id,
      source: this.parentId(),
    }
    this.speed = 600; // degrees turned per second
    this.idleCurrent = 0.006;  // ~6mA
    this.stallCurrent = 0.800; // ~800mA
    this.fullRotation = 180;   // 180° servo
    this.rotation = 0;
    this.rotationTime = 0;
    this.rotationTarget = 0;
    this.powerState.update(this.idleCurrent)
    this.updateState();
  }

  notifyPinUpdate() {
    this.updateState();
  }

  updateState() {
    let pin = this.pins.control;
    if (pin.net && pin.net.state === 'pwm') {
      let timeOn = pin.net.extra.period * pin.net.extra.dutyCycle;
      // Accept the following:
      //   - period size between 3ms and 100ms
      //   - pulse width between 800µs and 2200µs
      if (pin.net.extra.period > 3 && pin.net.extra.period < 100) {
        if (timeOn < 0.8)
          timeOn = 0.8;
        if (timeOn > 2.2) {
          timeOn = 2.2;
        }
        let rotationTarget = (1.5 - timeOn) * this.fullRotation;
        if (this.rotation !== rotationTarget) {
          this.rotationTarget = rotationTarget;
          this.rotationTime = performance.now();
          this.notifyUpdate();
        }
      }
    }
  }

  #updateRotation() {
    let now = performance.now();
    if (this.rotation !== this.rotationTarget) {
      this.powerState.update(this.stallCurrent)
      let elapsed = now - this.rotationTime;
      if (this.rotationTarget > this.rotation) {
        // Rotating clockwise.
        let newRotation = this.rotation + this.speed*elapsed/1000;
        if (newRotation > this.rotationTarget) {
          // Reached target rotation!
          newRotation = this.rotationTarget;
        }
        this.rotation = newRotation;
      } else {
        // Rotating counterclockwise.
        let newRotation = this.rotation - this.speed*elapsed/1000;
        if (newRotation < this.rotationTarget) {
          // Reached target rotation!
          newRotation = this.rotationTarget;
        }
        this.rotation = newRotation;
      }
      this.rotationTime = now;
      setTimeout(() => {this.notifyUpdate()}, 0);
    } else {
      this.powerState.update(this.idleCurrent)
    }
    return this.rotation;
  }

  getState() {
    this.#updateRotation();
    let state = {
      id: this.id,
      properties: `rotation ${this.rotation.toFixed(1)}°`,
      cssProperties: {
        rotation: `${this.rotation}deg`,
      },
      power: this.powerState.getState(),
    };
    return state;
  }
}

// colorProperties returns --color and --shadow CSS custom properties for use
// in SVG files. The --shadow custom property is used to give the illusion of
// light coming off the LED and is partially transparent when not fully bright.
function colorProperties(components) {
  let [r, g, b] = components;
  let color = 'rgb(' + r + ', ' + g + ', ' + b + ')';
  let max = Math.max(r, g, b);
  let a = max / 255;
  if (max == 0) {
    r = 0;
    g = 0;
    b = 0;
  } else {
    r = r / max * 255;
    g = g / max * 255;
    b = b / max * 255;
  }
  let shadow = 'rgba(' + r + ', ' + g + ', ' + b + ', ' + a + ')';
  return {
    color: color,
    shadow: shadow,
  };
}

function encodeSRGB(channel) {
  return Math.pow(channel, 1/2.2) * 255;
}

// Decode an array of numbers (assumed to be bytes in the range 0-255) as a
// little-endian number.
function decodeLittleEndian(buf) {
  let n = 0;
  for (let i=0; i<buf.length; i++) {
    n |= (buf[i] << i*8);
  }
  return n;
}

// Return gaussian noise with the given standard deviation.
// Useful for simulated ADC noise.
function randomNoise(stddev) {
  // Use the Box-Muller transform:
  // https://en.wikipedia.org/wiki/Box%E2%80%93Muller_method
  // There are faster algorithms, but this one is pretty simple.
  let u = Math.random();
  let v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v) * stddev;
}

// Simulate a signed ADC read operation. The input value is a value in the 0..1
// range, the bits is the number of bits of this ADC, and the noise is the
// random noise to add to the result (standard deviation).
function simulateADC(value, bits, noise) {
  // min/max value of the signed integer result.
  let maxValue = (1 << (bits - 1)) - 1;
  let minValue = -(1 << (bits - 1));

  // Calculate the ADC value.
  let result = Math.round(value * maxValue + randomNoise(noise));

  // Cap the result (saturate).
  result = Math.min(result, maxValue);
  result = Math.max(result, minValue);

  return result;
}
