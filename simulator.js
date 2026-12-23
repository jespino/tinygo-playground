// This file emulates a hardware board with an MCU and a set of external
// devices (LEDs etc.).

export { Simulator, upgradeOldState };

// The number of CSS pixels in a CSS millimeter. Yes, this is a constant,
// defined by the CSS specification. This doesn't correspond exactly to
// real-world pixels and millimeters, but millimeters should be pretty close.
// For more information:
// https://developer.mozilla.org/en-US/docs/Learn/CSS/Building_blocks/Values_and_units
const pixelsPerMillimeter = 96 / 25.4;

const inputCompileDelay = 1000;

// All the features supported in the 'features' config key.
const allFeatures = ['zoom', 'pan'];

// Encapsulate a single simulator HTML node. Handles starting/stopping the
// worker, refresh the schematic as needed, etc.
class Simulator {
  constructor(config) {
    // Store configuration.
    this.root = config.root;
    this.editor = config.editor;
    this.firmwareButton = config.firmwareButton;
    this.baseURL = config.baseURL || document.baseURI;
    this.apiURL = config.apiURL;
    this.features = new Set(config.features || allFeatures);
    this.schematicURL = config.schematicURL || new URL('./worker/webworker.js', this.baseURL);
    this.runnerURL = config.runnerURL || new URL('./worker/runner.js', this.baseURL);
    this.saveState = config.saveState || (() => {});

    // Initialize member variables.
    this.worker = null;
    this.workerUpdate = null;
    this._schematicRect = null;

    // Initialize root element.
    this.schematicElement = this.root.querySelector('.schematic');
    this.schematicWrapperElement = this.root.querySelector('.schematic-wrapper');
    this.tooltip = new Tooltip(this.root.querySelector('.schematic-tooltip'), this);
    this.#setupRoot();

    // Listen to changes from editor.
    if (this.editor) {
      this.#setupEditor();
    }

    // Make sure the 'download firmware' button works.
    if (this.firmwareButton) {
      this.firmwareButton.addEventListener('click', (e) => this.#flashFirmware(e));
    }

    // Start loading the parts panel (without blocking further initialization).
    // The page has either a list of draggable parts, or the older Add tab.
    if (this.root.querySelector('.parts-list')) {
      this.#loadPartsList();
    } else {
      this.#loadPartsPanel();
    }
  }

  // Set the project state. This must be done at load, and when the schematic is
  // switched for another. It does _not_ need to happen on each input: that's
  // something the simulator already takes care of.
  async setState(state) {
    // Don't allow downloading the firmware while switching the state out.
    if (this.firmwareButton) {
      this.firmwareButton.disabled = true;
    }

    upgradeOldState(state);

    // Redraw the schematic SVG.
    try {
      await this.refresh(state);
    } catch (e) {
      // Something went wrong. Instead of an endless "Restarting simulation..."
      // message, show it as an error.
      // This can happen for example when one of the SVGs cannot be loaded.
      console.error(e);
      this.terminal.appendError(`failed to refresh schematic: ${e}`);
      return;
    }

    // Start first compile.
    if (this.apiURL) {
      // Run the code in a web worker.
      this.#runWithAPI();
    }
  }

  // Return getBoundingClientRect for schematicElement. The value is cached and
  // cleared when scrolling (to make sure it is always up-to-date).
  get schematicRect() {
    if (this._schematicRect === null) {
      this._schematicRect = this.schematicElement.getBoundingClientRect();
    }
    return this._schematicRect;
  }

  // Configure the editor to listen to modifications.
  #setupEditor() {
    // Compile the code after a certain delay of inactivity.
    let inputCompileTimeout = null;
    this.editor.setModifyCallback(() => {
      // This callback is called with every input.
      if (inputCompileTimeout !== null) {
        clearTimeout(inputCompileTimeout);
      }
      inputCompileTimeout = setTimeout(async () => {
        inputCompileTimeout = null;
        this.schematic.state.code = this.editor.text();
        this.saveState();
        await this.refresh();
        this.#runWithAPI();
      }, inputCompileDelay);
    });
  }

  // Start a firmware file download. This can be used for drag-and-drop
  // programming supported by many modern development boards.
  #flashFirmware(e) {
    e.preventDefault();

    // Create a hidden form with the correct values that sends back the file with
    // the correct headers to make this a download:
    //     Content-Disposition: attachment; filename=firmware.hex
    let form = document.createElement('form');
    form.setAttribute('method', 'POST');
    form.setAttribute('action', `${this.apiURL}/compile?target=${this.schematic.parts.get('main').config.name}&format=${this.schematic.parts.get('main').config.firmwareFormat}`);
    form.classList.add('d-none');
    let input = document.createElement('input');
    input.setAttribute('type', 'hidden');
    input.setAttribute('name', 'code');
    input.value = this.editor.text();
    form.appendChild(input);
    document.body.appendChild(form);
    form.submit();
    form.remove();
  }

  // Initialize this simulator by setting up events etc.
  #setupRoot() {
    this.root.querySelector('.schematic-button-pause').addEventListener('click', e => {
      e.target.disabled = true; // disable until there's a reply from the worker
      e.stopPropagation();
      this.worker.postMessage({
        type: 'playpause',
      });
    });

    this.sound = new SoundPlayer(this.root);
    this.schematicEditor = new SchematicEditor(this);

    // Listen for keyboard events, to simulate button presses.
    this.schematicElement.addEventListener('keydown', e => {
      if (e.ctrlKey || e.metaKey || e.altKey) {
        return; // this is a shortcut
      }
      this.schematic.handleKey(e, true);
    });
    this.schematicElement.addEventListener('keyup', e => {
      this.schematic.handleKey(e, false);
    });
    this.schematicElement.addEventListener('blur', e => {
      // Lost focus, so un-press all pressed keys.
      this.schematic.handleBlur();
    })

    this.terminal = new Terminal(this.root.querySelector('.terminal'));

    // Switch active panel tab on click of a tab title.
    // This is only for the vscode theme.
    let tabs = this.root.querySelectorAll('.panels > .tabbar > .tab');
    for (let i=0; i<tabs.length; i++) {
      let tab = tabs[i];
      let panel = this.root.querySelectorAll('.panels > .tabcontent')[i];
      tab.addEventListener('click', e => {
        // Update active tab.
        let tabbar = tab.parentNode;
        tabbar.querySelector(':scope > .tab.active').classList.remove('active');
        tab.classList.add('active');

        // Update active tab content.
        let parent = tabbar.parentNode;
        parent.querySelector(':scope > .tabcontent.active').classList.remove('active');
        panel.classList.add('active');
      });
    }

    window.addEventListener('load', () => this.fixPartsLocation());
    window.addEventListener('resize', () => this.fixPartsLocation());
    // Collapsing a panel can resize the schematic, or only move it (in which
    // case the root element changes size).
    let resizeObserver = new ResizeObserver(() => this.fixPartsLocation());
    resizeObserver.observe(this.schematicElement);
    resizeObserver.observe(this.root);
    window.addEventListener('scroll', () => {
      // Note: this is a passive event so that it won't reduce scrolling
      // performance.
      this._schematicRect = null;
    }, {passive: true});

    // Track whether the power tab is visible.
    // This is to avoid updating it continuously if not needed.
    (new IntersectionObserver((entries) => {
      this.powerTabVisible = entries[0].isIntersecting;
      if (this.worker) {
        this.worker.postMessage({
          type: 'powerTabVisible',
          visible: this.powerTabVisible,
        });
      }
    })).observe(this.root.querySelector('.panel-power .power-table'));
  }

  // Initialize the parts panel at the bottom, from where new parts can be
  // added.
  async #loadPartsPanel() {
    let panel = this.root.querySelector('.panel-add .content');
    let partsURI = new URL('parts/parts.json', this.baseURL)
    let response = await fetch(partsURI);
    let json = await response.json();
    panel.innerHTML = '';
    for (let part of json.parts) {
      let config = {};
      // Show small image of the part.
      let image = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      image.setAttribute('width', '10mm');
      image.setAttribute('height', '10mm');
      image.classList.add('part-image');
      panel.appendChild(image);
      let svgPromise = loadSVG(new URL(part.config.svg, this.baseURL))
      svgPromise.then((svg) => {
        // If needed, shrink the image to fit the available space.
        let width = svg.getAttribute('width').replace('mm', '');
        let height = svg.getAttribute('height').replace('mm', '');
        let wrapper = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        wrapper.style.transform = `scale(min(1, min(calc(10 / ${width}), calc(10 / ${height}))))`;
        wrapper.appendChild(svg);
        image.appendChild(wrapper);
        applyOptions();
      });

      // Make sure the image looks as specified in the options (changeable via
      // dropdowns).
      let applyOptions = () => {
        if (config.color) {
          let color = 'rgb(' + config.color[0] + ',' + config.color[1] + ',' + config.color[2] + ')';
          image.style.setProperty('--plastic', color);
          image.style.setProperty('--shadow', color);
        }
      };

      // Part title.
      let titleDiv = document.createElement('div');
      titleDiv.textContent = part.config.humanName;
      panel.appendChild(titleDiv);

      // Options, such as color.
      let optionsDiv = document.createElement('div');
      for (let [optionKey, optionValues] of Object.entries(part.options || {})) {
        let select = this.root.querySelector('.templates > .panel-add-select').cloneNode(true);
        select.title = optionValues.title || optionKey;
        let defaultValue;
        if ('min' in optionValues) {
          // This is a range of numbers, so show each of them.
          let range = optionValues;
          defaultValue = config[optionKey] = range.default;
          optionValues = {};
          for (let i = range.min; i <= range.max; i++) {
            optionValues[i] = i;
          }
        }
        for (let [name, value] of Object.entries(optionValues)) {
          if (!(optionKey in config)) {
            // First option, add it to the config object as default.
            config[optionKey] = value;
          }
          let option = document.createElement('option');
          option.textContent = name;
          option.value = JSON.stringify(value);
          select.appendChild(option);
        }
        if (defaultValue !== undefined) {
          select.value = JSON.stringify(defaultValue);
        }
        select.addEventListener('change', e => {
          let value = JSON.parse(e.target.value);
          config[optionKey] = value;
          applyOptions();
        });
        optionsDiv.appendChild(select);
      }
      panel.appendChild(optionsDiv);

      // Button to add the part to the schematic.
      let buttonDiv = document.createElement('div');
      let button = this.root.querySelector('.templates > .panel-add-button').cloneNode(true);
      buttonDiv.appendChild(button);
      panel.appendChild(buttonDiv);

      // Start adding a part to the schematic when clicking the button.
      button.addEventListener('click', async e => {
        // Add the part to the UI schematic - but don't really make it part of the
        // running circuit yet. Imagine picking up a part and hovering just above
        // where you want to put it down.
        this.root.classList.add('adding-part');
        let id = newID();
        let data = {
          id: id,
          x: e.pageX - this.schematicRect.width/2 - this.schematicRect.x,
          y: e.pageY - this.schematicRect.height/2 - this.schematicRect.y,
        };
        if (part.location) {
          data.location = part.location;
        } else {
          data.config = createPartConfig(part, config);
        }
        newPart = await Part.load(data, this.schematic);
        this.schematic.addPart(newPart);

        // Truly add the part to the circuit when clicking on it.
        let onclick = e => {
          let part = newPart;
          part.rootElement.removeEventListener('click', onclick);
          newPart = null;
          this.root.classList.remove('adding-part');
          this.#commitPart(part, data);
        };
        newPart.rootElement.addEventListener('click', onclick);
      });
    }
  }

  // Add a part that is already visible in the schematic to the running circuit,
  // and save it.
  #commitPart(part, data) {
    this.schematic.connectPart(part, data);
    this.schematicEditor.commit();
  }

  // Send a message to the worker, if there is one. It isn't running after an
  // error, but the schematic can still be changed for the next run.
  postMessage(message) {
    this.worker?.postMessage(message);
  }

  // Initialize the list of parts. Parts are added to the schematic by clicking
  // on them or by dragging them to the right place.
  async #loadPartsList() {
    let list = this.root.querySelector('.parts-list');
    let response = await fetch(new URL('parts/parts.json', this.baseURL));
    let json = await response.json();
    let items = await Promise.all(json.parts.map(part => this.#createPartItem(part)));
    list.replaceChildren(...items);
  }

  // Create a single item for the list of parts.
  async #createPartItem(part) {
    let config = {};
    let item = document.createElement('div');
    item.classList.add('part-item');

    let button = document.createElement('button');
    button.type = 'button';
    button.classList.add('part-button');
    button.title = 'Click to add, or drag to the schematic';
    let svg = await loadSVG(new URL(part.config.svg, this.baseURL));
    let image = svg;
    let name = document.createElement('span');
    name.textContent = part.config.humanName;
    button.append(image, name);
    item.append(button);

    // Redraw the image, to match the chosen options.
    let updateImage = () => {
      let newImage = svg.cloneNode(true);
      newImage.classList.add('part-image');
      newImage.setAttribute('aria-hidden', 'true');
      applyPartSize(newImage, createPartConfig(part, config));
      if (config.color) {
        newImage.style.setProperty('--plastic', `rgb(${config.color})`);
        newImage.style.setProperty('--shadow', `rgb(${config.color})`);
      }
      image.replaceWith(newImage);
      image = newImage;
    };

    let add = position => this.#addNewPart(part, config, position);
    let numbers = document.createElement('div');
    numbers.classList.add('part-numbers');
    let initialized = false; // whether all options have a value
    for (let [key, values] of Object.entries(part.options || {})) {
      let onchange = value => {
        config[key] = value;
        if (initialized) {
          updateImage();
        }
      };
      if ('min' in values) {
        numbers.append(this.#createNumberOption(values, onchange, add));
      } else {
        item.append(this.#createPartOption(key, values, onchange));
      }
    }
    if (numbers.children.length) {
      item.classList.add('has-numbers');
      item.append(numbers);
    }
    initialized = true;
    updateImage();

    this.#setupPartButton(button, () => image, add);
    return item;
  }

  // Create an input to pick a number for a part option, with buttons to change
  // it. Pressing enter calls add().
  #createNumberOption(range, onchange, add) {
    let row = document.createElement('div');
    row.classList.add('part-number');
    let label = document.createElement('label');
    label.textContent = range.label || range.title;
    let input = document.createElement('input');
    input.id = 'part-number-' + newID();
    label.htmlFor = input.id;
    input.type = 'number';
    input.min = range.min;
    input.max = range.max;
    input.setAttribute('aria-label', range.title);

    let value;
    let setValue = newValue => {
      value = Math.min(Math.max(newValue, range.min), range.max);
      less.disabled = value === range.min;
      more.disabled = value === range.max;
      onchange(value);
    };
    let step = change => {
      setValue(value + change);
      input.value = value;
    };
    let less = this.#createStepButton('−', `Decrease ${range.title.toLowerCase()}`, () => step(-1));
    let more = this.#createStepButton('+', `Increase ${range.title.toLowerCase()}`, () => step(1));

    input.addEventListener('input', () => {
      // Ignore incomplete numbers while typing.
      if (input.value !== '' && input.validity.valid) {
        setValue(input.valueAsNumber);
      }
    });
    input.addEventListener('change', () => {
      setValue(Math.round(input.valueAsNumber) || range.default);
      input.value = value;
    });
    input.addEventListener('focus', () => input.select());
    input.addEventListener('keydown', e => {
      // Don't let keys like Delete change the selected part.
      e.stopPropagation();
      if (e.key === 'Enter') {
        input.dispatchEvent(new Event('change'));
        add();
      }
    });

    let stepper = document.createElement('div');
    stepper.classList.add('part-stepper');
    stepper.append(less, input, more);
    row.append(label, stepper);
    setValue(range.default);
    input.value = value;
    return row;
  }

  // Create a button that calls step() when clicked, and repeats that while it is
  // held down.
  #createStepButton(text, title, step) {
    const repeatDelay = 400; // milliseconds
    const repeatInterval = 70;
    let button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    button.title = title;
    button.setAttribute('aria-label', title);
    let timer = null;
    let repeated = false;
    let stop = () => {
      clearTimeout(timer);
      timer = null;
    };
    let repeat = () => {
      repeated = true;
      step();
      timer = button.disabled ? null : setTimeout(repeat, repeatInterval);
    };
    button.addEventListener('pointerdown', e => {
      stop();
      repeated = false;
      if (e.button === 0) {
        timer = setTimeout(repeat, repeatDelay);
      }
    });
    for (let event of ['pointerup', 'pointerleave', 'pointercancel']) {
      button.addEventListener(event, stop);
    }
    button.addEventListener('contextmenu', e => {
      if (timer || repeated) {
        e.preventDefault(); // caused by holding it on a touch screen
      }
    });
    button.addEventListener('click', e => {
      // Keyboard clicks have no pointer events, so detail is 0.
      if (!repeated || e.detail === 0) {
        step();
      }
      repeated = false;
    });
    return button;
  }

  // Create a row of buttons to pick one of the values of a part option. The
  // first value is the default.
  #createPartOption(key, values, onchange) {
    let row = document.createElement('div');
    row.classList.add('part-options');
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', key);
    for (let [name, value] of Object.entries(values)) {
      let button = document.createElement('button');
      button.type = 'button';
      button.title = name;
      if (key === 'color') {
        button.classList.add('part-color');
        button.style.backgroundColor = `rgb(${value})`;
        button.setAttribute('aria-label', name);
      } else {
        button.textContent = name;
      }
      let select = () => {
        for (let other of row.children) {
          other.setAttribute('aria-pressed', other === button);
        }
        onchange(value);
      };
      button.addEventListener('click', select);
      row.append(button);
      if (row.children.length === 1) {
        select();
      }
    }
    return row;
  }

  // Call add() when the button is clicked, or call add([x, y]) when it is
  // dragged to the schematic.
  #setupPartButton(button, getImage, add) {
    const dragThreshold = 5; // pixels to move before a click becomes a drag
    let start = null;
    let ghost = null;
    let dragged = false;

    let overSchematic = (e) => {
      return document.elementFromPoint(e.clientX, e.clientY)?.closest('.schematic') === this.schematicElement;
    };
    let onkeydown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        stop();
      }
    };
    let stop = () => {
      start = null;
      if (ghost) {
        ghost.remove();
        ghost = null;
        this.root.classList.remove('dragging-part', 'drop-part');
        document.removeEventListener('keydown', onkeydown, true);
      }
    };

    button.addEventListener('pointerdown', e => {
      dragged = false;
      if (e.button === 0 && e.isPrimary) {
        start = e;
        button.setPointerCapture(e.pointerId);
      }
    });
    button.addEventListener('pointermove', e => {
      if (!start) {
        return;
      }
      if (!ghost) {
        if (Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) < dragThreshold) {
          return;
        }
        // Show the part under the cursor, at the size it will have.
        dragged = true;
        ghost = getImage().cloneNode(true);
        ghost.classList.replace('part-image', 'part-ghost');
        this.root.append(ghost);
        this.root.classList.add('dragging-part');
        document.addEventListener('keydown', onkeydown, true);
      }
      ghost.style.transform = `translate(${e.clientX}px, ${e.clientY}px) translate(-50%, -50%) scale(${this.schematic.scale})`;
      this.root.classList.toggle('drop-part', overSchematic(e));
    });
    button.addEventListener('pointerup', e => {
      let dropped = ghost && overSchematic(e);
      stop();
      if (dropped) {
        add(this.schematic.schematicPosition(e));
      }
    });
    button.addEventListener('pointercancel', stop);
    button.addEventListener('lostpointercapture', stop);
    button.addEventListener('click', e => {
      // Keyboard clicks have no pointer events, so detail is 0.
      if (!dragged || e.detail === 0) {
        add();
      }
      dragged = false;
    });
  }

  // Add a new part to the schematic, either at the given position or at a free
  // spot near the center.
  async #addNewPart(part, config, position) {
    let schematic = this.schematic;
    let data = {
      id: newID(),
      x: 0,
      y: 0,
    };
    if (part.location) {
      data.location = part.location;
    } else {
      data.config = createPartConfig(part, config);
    }
    let newPart = await Part.load(data, schematic);
    if (!this.schematicEditor.canEdit || schematic !== this.schematic) {
      return; // the schematic is being replaced
    }
    [data.x, data.y] = position || schematic.findFreePosition(newPart);
    schematic.addPart(newPart);
    if (!position) {
      schematic.zoomToShow(newPart);
    }
    this.#commitPart(newPart, data);
    // Wait until the click has been handled, because a click deselects parts.
    setTimeout(() => this.schematicEditor.select([newPart]));
  }

  // Work around a rendering bug in Firefox. Without it, parts of the SVG might
  // disappear. It is caused by "transform: translate(50%, 50%)".
  // It might be possible to remove this code once this bug is fixed.
  // https://bugzilla.mozilla.org/show_bug.cgi?id=1747238
  fixPartsLocation() {
    this._schematicRect = this.schematicElement.getBoundingClientRect();
    this.schematicWrapperElement.style.transform = `translate(${this.schematicRect.width/2}px, ${this.schematicRect.height/2}px)`;
    this.schematicEditor.controlPanel.updatePosition();
  }

  #stopWorker() {
    this.sound.silence();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
      if (this.workerUpdate !== null) {
        cancelAnimationFrame(this.workerUpdate);
        this.workerUpdate = null;
      }
    }
  }

  // Refresh simulator. This needs to be called before calling run().
  // It also needs to be called before running new code (by calling run()
  // again).
  // The newState paramter can be provided if the board/schematic will change in
  // the next run.
  async refresh(newState) {
    // Kill previous worker, if it is running.
    this.#stopWorker();

    // If there was a new state (for example, when switching to a different
    // board), restart the Schematic.
    if (newState) {
      upgradeOldState(newState);
      this.schematicEditor.clearSelection();
      this.sound.clear();
      this.schematic = new Schematic(this, this.root, newState);
    }

    // Redraw screen.
    this.schematic.root.classList.add('compiling');
    this.terminal.clear('Restarting simulation...');
    await this.schematic.refresh();

    // Only set the firmware button as enabled when supported by the main part.
    if (this.firmwareButton) {
      this.firmwareButton.disabled = this.schematic.parts.get('main').config.firmwareFormat === undefined;
    }

    // Start new worker.
    this.worker = new Worker(this.schematicURL);
    this.worker.onmessage = (e) => {
      this.#workerMessage(e.target, e.data);
    };
  }

  #runWithAPI() {
    let compiler = this.schematic.state.compiler || 'tinygo'; // fallback to tinygo
    let page = document.location.origin + document.location.pathname;
    if (document.location.pathname.startsWith('/play/s/')) {
      // Strip the 'share' location from the URL to be tracked.
      page = document.location.origin + '/play/';
    }
    this.run({
      url: `${this.apiURL}/compile?compiler=${compiler}&format=wasi&target=${this.schematic.parts.get('main').config.name}`,
      method: 'POST',
      body: this.editor.text(),
      headers: {
        // Some tracking information, to know how often a given playground page
        // is loaded and how often it is being used (modified).
        'TinyGo-Page': page,
        'TinyGo-Modified': this.editor.textModified,
      },
    });
  }

  // Run a new binary. The `refresh` method must have been called before to stop
  // the previous run.
  // The binary can either be a Uint8Array or an object with parameters 'url',
  // 'method' and 'body' that can be used in a fetch() call.
  run(binary) {
    this.worker.postMessage({
      type: 'start',
      config: this.schematic.configForWorker(),
      binary: binary,
      runnerURL: this.runnerURL.toString(),
      powerTabVisible: this.powerTabVisible,
    });
  }

  // Show a compiler error. This can be called instead of run() to show the
  // compiler error in the output view.
  showCompilerError(msg) {
    this.terminal.appendError(msg);
  }

  #workerMessage(worker, msg) {
    // Perhaps this worker exited and had some queued messages?
    if (worker !== this.worker) {
      return;
    }

    if (msg.type === 'connections') {
      this.schematic.updateConnections(msg.pinLists);
    } else if (msg.type === 'properties') {
      // Set properties in the properties panel at the bottom.
      this.schematic.setProperties(msg.properties);
    } else if (msg.type === 'power') {
      // Set power consumption in the panel at the bottom.
      this.schematic.setPower(msg.powerTree);
    } else if (msg.type === 'compiling') {
      // POST request has been sent, waiting for compilation to finish.
      this.terminal.clear('Compiling...');
    } else if (msg.type == 'loading') {
      // Code has started loading in the worker.
      this.terminal.clear('Loading...');
      // Request an update.
      worker.postMessage({
          type: 'getUpdate',
      });
      // Clear diagnostics left over from a previous compile.
      if (this.editor) {
        this.editor.setDiagnostics([]);
      }
    } else if (msg.type === 'started') {
      // WebAssembly code was loaded and will start now.
      this.schematic.root.classList.remove('compiling');
      this.terminal.clear('Running...');
    } else if (msg.type === 'exited') {
      // Signal to the user that the program has exited.
      let text = 'Exited';
      if (msg.exitCode) {
        text = `Exited (exitcode: ${msg.exitCode})`;
      }
      this.terminal.appendMessage(text);
      this.sound.silence();
    } else if (msg.type == 'notifyUpdate') {
      // The web worker is signalling that there are updates.
      // It won't repeat this message until the updates have been read using
      // getUpdate.
      // Request the updates in a requestAnimationFrame: this makes sure
      // updates are only pushed when needed.
      this.workerUpdate = requestAnimationFrame(() => {
        this.workerUpdate = null;
        // Now request these updates.
        worker.postMessage({
          type: 'getUpdate',
        });
      });
    } else if (msg.type == 'update') {
      // Received updates (such as LED state changes) from the web worker after
      // a getUpdate message.
      // Update the UI with the new state.
      this.schematic.update(msg.updates);
    } else if (msg.type === 'powerUpdates') {
      for (let [id, update] of Object.entries(msg.updates)) {
        this.schematic.updatePower(id, update);
      }
    } else if (msg.type === 'speed') {
      // Change speed, also used to pause the worker.
      this.schematic.setSpeed(msg.speed);
    } else if (msg.type == 'error') {
      // There was an error. Terminate the worker, it has no more work to do.
      this.#stopWorker();
      this.schematic.root.classList.remove('compiling');
      let [output, diagnostics] = parseCompilerErrors(msg.message);
      this.terminal.appendError(output);
      if (msg.source === 'compiler') {
        if (this.editor) {
          this.editor.setDiagnostics(diagnostics);
        }
      }
    } else if (msg.type === 'stdout') {
      this.terminal.write(msg.data);
    } else {
      console.warn('unknown worker message:', msg.type, msg);
    }
  }

  // Share the code in the editor. Returns the share ID, which can be used as
  // part of a URL.
  async share() {
    // Get the current state.
    this.schematic.state.code = this.editor.text();
    this.saveState();

    // Save this snippet.
    let response = await fetch(`${this.apiURL}/share`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(this.schematic.state),
    });
    let data = await response.json();

    // The caller can decide what to do with this, like updating the current URL
    // or open tinygo.org/play/s/<id>
    return data.id;
  }
}

// Plays the sound of buzzers.
class SoundPlayer {
  constructor(root) {
    this.sounds = new Map(); // from part ID to its sound
    this.context = null;
    this.muted = false;
    this.paused = false;
    try {
      this.muted = localStorage.tinygo_playground_muted === 'true';
    } catch (e) {
      // Storage is not available, for example in VS Code.
    }

    this.button = document.createElement('button');
    this.button.type = 'button';
    this.button.className = 'schematic-button schematic-button-sound';
    this.button.innerHTML = `<svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6v4H5l3.5 3V3L5 6z"/><path class="sound-on" d="M11 6a3 3 0 0 1 0 4M12.7 4a6 6 0 0 1 0 8"/><path class="sound-off" d="m11 6.2 3.6 3.6m0-3.6L11 9.8"/></svg>`;
    this.button.hidden = true;
    this.button.addEventListener('click', () => {
      this.muted = !this.muted;
      try {
        localStorage.tinygo_playground_muted = this.muted;
      } catch (e) {
        // Not saved, see above.
      }
      this.#update();
    });
    root.querySelector('.schematic-buttons')?.prepend(this.button);

    // Browsers only allow sound after the user interacted with the page.
    for (let event of ['pointerup', 'keydown']) {
      document.addEventListener(event, () => this.#update());
    }
    document.addEventListener('visibilitychange', () => this.#update());
  }

  // Set the sound of a part, a frequency of 0 is silence.
  set(id, {frequency, volume}) {
    let sound = this.sounds.get(id);
    if (!sound) {
      sound = {frequency: 0, volume: 0, oscillator: null, gain: null};
      this.sounds.set(id, sound);
    }
    sound.frequency = frequency;
    sound.volume = volume;
    this.#update();
  }

  setPaused(paused) {
    this.paused = paused;
    this.#update();
  }

  // Stop all sounds, because the program was stopped.
  silence() {
    for (let sound of this.sounds.values()) {
      sound.frequency = 0;
      sound.volume = 0;
    }
    this.#update();
  }

  remove(id) {
    let sound = this.sounds.get(id);
    if (sound) {
      sound.oscillator?.stop();
      sound.gain?.disconnect();
      this.sounds.delete(id);
      this.#update();
    }
  }

  clear() {
    for (let id of [...this.sounds.keys()]) {
      this.remove(id);
    }
  }

  #update() {
    const maxVolume = 0.08; // square waves are loud
    this.button.hidden = !this.sounds.size;
    this.button.classList.toggle('muted', this.muted);
    this.button.title = this.muted ? 'Turn on the sound' : 'Turn off the sound';
    this.button.setAttribute('aria-label', this.button.title);

    let play = !this.muted && !this.paused && !document.hidden;
    if (play && !this.context && navigator.userActivation?.hasBeenActive !== false &&
        [...this.sounds.values()].some(sound => sound.frequency)) {
      this.context = new AudioContext();
    }
    if (!this.context) {
      return;
    }
    if (play) {
      this.context.resume();
    } else {
      this.context.suspend();
    }
    for (let sound of this.sounds.values()) {
      if (sound.frequency && !sound.oscillator) {
        sound.gain = new GainNode(this.context, {gain: 0});
        sound.gain.connect(this.context.destination);
        sound.oscillator = new OscillatorNode(this.context, {type: 'square'});
        sound.oscillator.connect(sound.gain);
        sound.oscillator.start();
      }
      if (sound.oscillator) {
        if (sound.frequency) {
          sound.oscillator.frequency.value = Math.min(sound.frequency, this.context.sampleRate / 2);
        }
        // Change the volume gradually to avoid clicks.
        sound.gain.gain.setTargetAtTime(sound.volume * maxVolume, this.context.currentTime, 0.003);
      }
    }
  }
}

// Colors that can be picked for a wire. The name is stored in the project.
const wireColors = {
  green: '#0b9444',
  blue: '#2474e8',
  yellow: '#f0c000',
  orange: '#f07d1a',
  purple: '#9145cf',
  white: '#f3f3f3',
  red: '#d92d2d',
  black: '#2e2e2e',
};

// The colors given to new wires that aren't used for power or ground.
const signalColors = ['green', 'blue', 'yellow', 'orange', 'purple', 'white'];

// What can be changed by the user in each type of sensor. The values are stored
// in the project.
const partControls = {
  potentiometer: [{key: 'position', title: 'Position', unit: '%', min: 0, max: 100, step: 1, default: 50}],
  photoresistor: [{key: 'light', title: 'Light', unit: ' lux', min: 1, max: 10000, default: 300, logarithmic: true}],
  thermistor: [{key: 'temperature', title: 'Temperature', unit: '°C', min: -20, max: 100, step: 0.5, default: 22}],
  soilmoisture: [{key: 'moisture', title: 'Moisture', unit: '%', min: 0, max: 100, step: 1, default: 40}],
  joystick: [
    {key: 'x', title: 'X', unit: '%', min: -100, max: 100, step: 1, default: 0},
    {key: 'y', title: 'Y', unit: '%', min: -100, max: 100, step: 1, default: 0},
  ],
  hcsr04: [{key: 'distance', title: 'Distance', unit: ' cm', min: 2, max: 390, step: 1, default: 50}],
  bme280: [
    {key: 'temperature', title: 'Temperature', unit: '°C', min: -40, max: 85, step: 0.5, default: 22},
    {key: 'humidity', title: 'Humidity', unit: '%', min: 0, max: 100, step: 1, default: 45},
    {key: 'pressure', title: 'Pressure', unit: ' hPa', min: 300, max: 1100, step: 1, default: 1013},
  ],
  mpu6050: [
    {key: 'roll', title: 'Roll', unit: '°', min: -180, max: 180, step: 1, default: 0},
    {key: 'pitch', title: 'Pitch', unit: '°', min: -90, max: 90, step: 1, default: 0},
    {key: 'turn', title: 'Turn speed', unit: '°/s', min: -250, max: 250, step: 5, default: 0},
  ],
  lis3dh: [
    {key: 'tiltX', title: 'Tilt right', unit: '°', min: -90, max: 90, step: 1, default: 0},
    {key: 'tiltY', title: 'Tilt down', unit: '°', min: -90, max: 90, step: 1, default: 0},
  ],
};

// Convert the value of a control to a number between 0 and 1, and back.
function valueToFraction(control, value) {
  if (control.logarithmic) {
    return Math.log(value / control.min) / Math.log(control.max / control.min);
  }
  return (value - control.min) / (control.max - control.min);
}
function fractionToValue(control, fraction) {
  if (control.logarithmic) {
    // Two significant digits is enough.
    return parseFloat((control.min * Math.pow(control.max / control.min, fraction)).toPrecision(2));
  }
  return control.min + Math.round(fraction * (control.max - control.min) / control.step) * control.step;
}

// Sliders that are shown next to the selected sensor.
class ControlPanel {
  constructor(simulator) {
    this.simulator = simulator;
    this.part = null;
    this.element = document.createElement('div');
    this.element.classList.add('part-controls');
    this.element.hidden = true;
    simulator.root.append(this.element);
  }

  // Show the controls of this part, or hide them if there are none.
  show(part) {
    if (part === this.part) {
      return;
    }
    let controls = part?.controls || [];
    this.part = controls.length ? part : null;
    this.element.hidden = !this.part;
    this.element.replaceChildren(...controls.map(control => {
      let label = document.createElement('label');
      let title = document.createElement('span');
      title.textContent = control.title;
      let input = document.createElement('input');
      input.type = 'range';
      input.min = 0;
      input.max = 1;
      input.step = control.step ? control.step / (control.max - control.min) : 0.005;
      let output = document.createElement('output');
      // Reserve space for the longest value, so that the size doesn't change.
      let lengths = [control.min, control.max, control.max - (control.step || 0)].map(value => (value + control.unit).length);
      output.style.width = Math.max(...lengths) + 'ch';
      input.addEventListener('input', () => {
        part.setValue(control.key, fractionToValue(control, input.valueAsNumber));
      });
      input.addEventListener('change', () => this.simulator.schematicEditor.commit());
      label.append(title, input, output);
      return label;
    }));
    this.update();
  }

  // Update the sliders and the position.
  update() {
    if (!this.part) {
      return;
    }
    for (let [i, control] of this.part.controls.entries()) {
      let [, input, output] = this.element.children[i].children;
      let value = this.part.values[control.key];
      output.textContent = value + control.unit;
      input.setAttribute('aria-valuetext', output.textContent);
      if (fractionToValue(control, input.valueAsNumber) !== value) {
        input.value = valueToFraction(control, value);
      }
    }
    this.updatePosition();
  }

  // Place the controls next to the part, where they cover other parts the
  // least. Below the part is preferred.
  updatePosition() {
    if (!this.part) {
      return;
    }
    const margin = 10; // pixels
    let schematic = this.simulator.schematicRect;
    let getBox = element => {
      let rect = element.getBoundingClientRect();
      return {left: rect.x - schematic.x, top: rect.y - schematic.y, width: rect.width, height: rect.height};
    };
    let part = getBox(this.part.background);
    let view = {left: 0, top: 0, width: schematic.width, height: schematic.height};
    this.element.classList.toggle('out-of-view', !overlap(part, view));
    let others = [...this.simulator.schematic.parts.values()]
      .filter(other => other.container && other !== this.part)
      .map(other => getBox(other.background));
    let buttons = [...this.simulator.root.querySelectorAll('.schematic-tools, .schematic-view, .schematic-buttons')].map(getBox);
    let {offsetWidth: width, offsetHeight: height} = this.element;
    let centerX = part.left + part.width/2 - width/2;
    let centerY = part.top + part.height/2 - height/2;
    let best = null;
    for (let [x, y] of [
      [centerX, part.top + part.height + margin],
      [centerX, part.top - height - margin],
      [part.left + part.width + margin, centerY],
      [part.left - width - margin, centerY],
    ]) {
      // Keep it visible, even if that means it isn't centered.
      let left = Math.max(0, Math.min(x, schematic.width - width));
      let top = Math.max(0, Math.min(y, schematic.height - height));
      let box = {left, top, width, height};
      let cost = overlap(box, part) * 10 + Math.hypot(left - x, top - y);
      for (let other of others) {
        cost += overlap(box, other);
      }
      for (let button of buttons) {
        cost += overlap(box, button) * 5;
      }
      if (!best || cost < best.cost) {
        best = {left, top, cost};
      }
    }
    this.element.style.left = best.left + 'px';
    this.element.style.top = best.top + 'px';
  }
}

// Return the area that two boxes have in common.
function overlap(a, b) {
  let width = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
  let height = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
  return Math.max(width, 0) * Math.max(height, 0);
}

// Map from SVG elements to the Part, Pin, or Wire they belong to.
const svgObjects = new WeakMap();

// Find the object that an SVG element inside the given container belongs to.
function findObject(element, selector) {
  let container = element.closest?.(selector);
  return container ? svgObjects.get(container) : undefined;
}

function createSVG(name, ...classes) {
  let el = document.createElementNS('http://www.w3.org/2000/svg', name);
  el.classList.add(...classes);
  return el;
}

function newID() {
  return Math.random().toString(36).slice(2);
}

// Round to 0.1mm, to keep saved projects small.
function roundMM(value) {
  return Math.round(value * 10) / 10;
}

// Copied parts and wires. This is shared so that they can be pasted in a
// different project.
let clipboard = null;

// The editor that was used last, there can be multiple on a page.
let activeEditor = null;

// Handles all user input in the schematic: selecting, moving, and wiring parts,
// undo/redo, and moving around.
class SchematicEditor {
  constructor(simulator) {
    this.simulator = simulator;
    this.root = simulator.root;
    this.svg = simulator.schematicElement;
    this.hint = this.root.querySelector('.schematic-hint'); // may be missing
    this.canPan = simulator.features.has('pan');
    this.canZoom = simulator.features.has('zoom');
    this.root.classList.toggle('can-pan', this.canPan);

    this.selection = new Set(); // Part and Wire objects
    this.press = null;          // pointer that is currently held down
    this.touches = new Map();   // active touch points, to detect a pinch
    this.wire = null;           // wire that is being drawn
    this.replacedWire = null;   // existing wire that is being reconnected
    this.targetPin = null;      // pin that the new wire would connect to
    this.cursor = null;         // last known position of the mouse in the schematic
    this.busy = false;          // whether parts are being loaded
    this.controlPanel = new ControlPanel(simulator);

    this.svg.addEventListener('pointerdown', e => this.#pointerDown(e));
    this.svg.addEventListener('dblclick', e => this.#doubleClick(e));
    this.svg.addEventListener('contextmenu', e => {
      if (this.canPan || this.wire) {
        // Firefox still shows the context menu while holding shift.
        e.preventDefault();
      }
    });
    this.svg.addEventListener('pointerleave', () => this.cursor = null);
    document.addEventListener('pointerdown', e => {
      if (!this.root.contains(e.target)) {
        this.cancelWire();
        this.clearSelection();
      }
    });
    document.addEventListener('pointermove', e => this.#pointerMove(e));
    document.addEventListener('pointerup', e => this.#pointerUp(e));
    document.addEventListener('pointercancel', e => this.#pointerCancel(e));
    document.addEventListener('keydown', e => this.#keyDown(e));
    if (this.canZoom) {
      this.svg.addEventListener('wheel', e => {
        // This would result in a bounce effect on Safari and make the scrolling
        // a lot less smooth.
        e.preventDefault();
        // Browsers send a pinch on a trackpad as ctrl+wheel, with small deltas.
        let factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.001));
        this.schematic.zoom(factor, ...this.schematic.cursorPosition(e));
      }, {passive: false});
    }
    this.#setupTools();
  }

  get schematic() {
    return this.simulator.schematic;
  }

  get canEdit() {
    return !!this.schematic?.parts && !this.busy && !this.root.classList.contains('compiling');
  }

  // Buttons to control the schematic. Not all pages have them.
  #setupTools() {
    let actions = {
      'undo': () => this.undo(),
      'redo': () => this.redo(),
      'rotate': () => this.rotate(45),
      'duplicate': () => this.duplicate(),
      'delete': () => this.deleteSelection(),
      'zoom-in': () => this.schematic.zoom(1.25, 0, 0),
      'zoom-out': () => this.schematic.zoom(1/1.25, 0, 0),
      'zoom-reset': () => this.schematic.resetView(),
      'zoom-fit': () => this.schematic.zoomToFit(),
    };
    this.tools = {};
    for (let button of this.root.querySelectorAll('[data-action]')) {
      this.tools[button.dataset.action] = button;
      button.addEventListener('click', () => {
        if (this.schematic?.parts) {
          actions[button.dataset.action]();
        }
      });
    }

    let help = this.root.querySelector('.schematic-help');
    document.addEventListener('pointerdown', e => {
      if (help && !help.contains(e.target)) {
        help.open = false;
      }
    });

    this.colorTools = this.root.querySelector('.wire-colors');
    for (let [name, color] of Object.entries(this.colorTools ? wireColors : {})) {
      let button = document.createElement('button');
      button.type = 'button';
      button.title = `Make wire ${name}`;
      button.setAttribute('aria-label', button.title);
      button.dataset.color = name;
      button.style.backgroundColor = color;
      button.addEventListener('click', () => {
        if (this.canEdit) {
          this.selectedWires.forEach(wire => wire.setColor(name));
          this.commit();
        }
      });
      this.colorTools.append(button);
    }
  }

  // Update the buttons to match the current state.
  updateTools() {
    let setDisabled = (name, disabled) => {
      if (this.tools[name]) {
        this.tools[name].disabled = disabled;
      }
    };
    let schematic = this.schematic;
    let parts = this.selectedParts;
    let wires = this.selectedWires;
    setDisabled('undo', !schematic?.undoStack.length);
    setDisabled('redo', !schematic?.redoStack.length);
    setDisabled('rotate', !parts.length);
    setDisabled('duplicate', !parts.some(part => part.id !== 'main'));
    setDisabled('delete', !wires.length && !parts.some(part => part.id !== 'main'));
    if (this.tools['zoom-reset'] && schematic) {
      this.tools['zoom-reset'].textContent = Math.round(schematic.scale * 100) + '%';
    }
    if (this.colorTools) {
      this.colorTools.hidden = !wires.length;
      for (let button of this.colorTools.children) {
        button.setAttribute('aria-pressed', wires.every(wire => wire.colorName === button.dataset.color));
      }
    }
  }

  #setHint(text) {
    if (this.hint) {
      this.hint.textContent = text;
      this.hint.hidden = !text;
    }
  }

  // Selection

  get selectedParts() {
    return [...this.selection].filter(item => item instanceof Part);
  }

  get selectedWires() {
    return [...this.selection].filter(item => item instanceof Wire);
  }

  // Replace the current selection.
  select(items) {
    for (let item of this.selection) {
      item.setSelected(false);
    }
    this.selection = new Set(items);
    for (let item of this.selection) {
      item.setSelected(true);
    }
    // Only a single wire can be edited at a time.
    if (this.selection.size === 1 && this.selectedWires.length) {
      this.selectedWires[0].showHandles();
    }
    this.controlPanel.show(this.selection.size === 1 ? this.selectedParts[0] : null);
    this.updateTools();
  }

  clearSelection() {
    this.select([]);
  }

  #toggleSelected(item) {
    let items = new Set(this.selection);
    if (!items.delete(item)) {
      items.add(item);
    }
    this.select(items);
  }

  // The parts and wires are recreated on each run. These two functions make sure
  // the same ones are selected afterwards.
  beforeRefresh() {
    this.#cancelPress();
    this.cancelWire();
    let parts = new Set(this.selectedParts.map(part => part.id));
    let wires = new Set(this.selectedWires.map(wire => wire.data));
    this.selection.clear();
    return {parts, wires};
  }

  afterRefresh(selected) {
    let parts = [...this.schematic.parts.values()].filter(part => selected.parts.has(part.id));
    let wires = this.schematic.wires.filter(wire => selected.wires.has(wire.data));
    this.select([...parts, ...wires]);
  }

  // Editing

  // Save the changes, as a new step that can be undone. Changes with the same
  // mergeKey that follow each other quickly are combined in one step.
  commit(mergeKey) {
    this.schematic.recordHistory(mergeKey);
    this.simulator.saveState();
    this.updateTools();
  }

  undo() {
    return this.#travel(this.schematic.undoStack, this.schematic.redoStack);
  }

  redo() {
    return this.#travel(this.schematic.redoStack, this.schematic.undoStack);
  }

  // Go to the last state in 'from', and store the current one in 'to'.
  async #travel(from, to) {
    this.cancelWire();
    if (!this.canEdit || !from.length) {
      return;
    }
    let schematic = this.schematic;
    let target = from[from.length - 1];
    this.busy = true;
    try {
      if (!await schematic.applySnapshot(target)) {
        return;
      }
      from.pop();
      to.push(schematic.snapshot);
      schematic.snapshot = target;
      schematic.mergeKey = undefined;
      this.simulator.saveState();
    } finally {
      this.busy = false;
    }
    // Some of the selected items may be gone.
    this.select([...this.selection].filter(item => schematic.contains(item)));
  }

  deleteSelection() {
    if (!this.canEdit) {
      return;
    }
    let items = [...this.selection].filter(item => item.id !== 'main');
    if (!items.length) {
      return;
    }
    this.clearSelection();
    this.schematic.removeItems(items);
    this.commit();
  }

  rotate(angle) {
    let parts = this.selectedParts;
    if (!this.canEdit || !parts.length) {
      return;
    }
    // Rotate around the center of the selected parts.
    let xs = parts.map(part => part.data.x);
    let ys = parts.map(part => part.data.y);
    let centerX = (Math.min(...xs) + Math.max(...xs)) / 2;
    let centerY = (Math.min(...ys) + Math.max(...ys)) / 2;
    let cos = Math.cos(angle / 180 * Math.PI);
    let sin = Math.sin(angle / 180 * Math.PI);
    this.schematic.startMove(parts)((x, y) => [
      centerX + (x - centerX) * cos - (y - centerY) * sin,
      centerY + (x - centerX) * sin + (y - centerY) * cos,
    ], angle);
    this.commit();
  }

  // Return a copy of the selected parts and the wires between them.
  #copySelection() {
    let parts = this.selectedParts.filter(part => part.id !== 'main');
    let wires = this.schematic.wires.filter(wire => parts.includes(wire.from.part) && parts.includes(wire.to.part));
    return structuredClone({
      parts: parts.map(part => part.data),
      wires: wires.map(wire => wire.data),
    });
  }

  duplicate() {
    return this.#insert(this.#copySelection(), 8, 8);
  }

  #paste() {
    if (!clipboard) {
      return;
    }
    let dx = 8;
    let dy = 8;
    if (this.cursor) {
      // Put the center of the copied parts below the cursor.
      let xs = clipboard.parts.map(part => part.x);
      let ys = clipboard.parts.map(part => part.y);
      dx = this.cursor[0] - (Math.min(...xs) + Math.max(...xs)) / 2;
      dy = this.cursor[1] - (Math.min(...ys) + Math.max(...ys)) / 2;
    }
    return this.#insert(clipboard, dx, dy);
  }

  // Add copies of the given parts and wires.
  async #insert(source, dx, dy) {
    if (!this.canEdit || !source.parts.length) {
      return;
    }
    let {parts, wires} = structuredClone(source);
    let ids = new Map();
    for (let part of parts) {
      let id = newID();
      ids.set(part.id, id);
      part.id = id;
      part.x += dx;
      part.y += dy;
    }
    for (let wire of wires) {
      for (let side of ['from', 'to']) {
        let pos = wire[side].lastIndexOf('.');
        wire[side] = ids.get(wire[side].slice(0, pos)) + wire[side].slice(pos);
      }
      wire.points = wire.points?.map(([x, y]) => [roundMM(x + dx), roundMM(y + dy)]);
    }

    let schematic = this.schematic;
    this.busy = true;
    try {
      if (!await schematic.addItems(parts, wires)) {
        return;
      }
    } finally {
      this.busy = false;
    }
    this.commit();
    this.select(parts.map(data => schematic.parts.get(data.id)));
  }

  // Pointer input

  #pointerDown(e) {
    activeEditor = this;
    if (!this.schematic?.parts || newPart) {
      return;
    }
    if (e.pointerType === 'touch') {
      this.touches.set(e.pointerId, e);
      if (this.touches.size === 2 && this.canZoom && this.canPan) {
        this.#cancelPress();
        return;
      }
    }
    if (this.press || this.touches.size > 1) {
      return;
    }

    let action;
    if (e.button === 1 || e.button === 2) {
      action = this.#panAction();
      if (e.button === 2) {
        action.click = () => this.cancelWire();
      }
      e.preventDefault(); // no autoscroll
      this.svg.focus({preventScroll: true});
    } else if (e.button === 0) {
      action = this.#findAction(e);
    }
    if (action) {
      // A press only becomes a drag once the pointer has moved a bit.
      this.press = {start: e, dragging: false, ...action};
    }
  }

  // Find a knob, joystick, or button at this location, also when an unselected
  // wire is drawn over it.
  #findControl(e) {
    for (let element of document.elementsFromPoint(e.clientX, e.clientY)) {
      let wire = findObject(element, '.wire');
      if (!wire) {
        return element.closest('[data-knob], [data-stick], [data-clickarea]');
      }
      if (this.selection.has(wire)) {
        return null;
      }
    }
    return null;
  }

  // Determine what clicking or dragging does at this location.
  #findAction(e) {
    if (this.wire) {
      return {...this.#panAction(), click: e => this.#placeWire(e)};
    }
    if (this.canEdit) {
      let handle = e.target.closest('.wire-handle');
      if (handle) {
        return this.#handleAction(svgObjects.get(handle), handle.dataset);
      }
      let pin = findObject(e.target, '[data-pin]');
      if (pin) {
        return {
          click: e => this.#startWire(pin, e),
          dragStart: e => this.#startWire(pin, e),
          drag: () => {}, // the wire always follows the cursor
          dragEnd: e => this.#placeWire(e),
          cancel: () => this.cancelWire(),
        };
      }
      let target = this.#findControl(e) || e.target;
      let wire = findObject(target, '.wire');
      if (wire) {
        return this.#wireAction(wire);
      }
      let part = findObject(target, '.board-container');
      let knob = target.closest('[data-knob]');
      if (part && knob && !e.shiftKey) {
        return this.#knobAction(part, knob);
      }
      if (part && target.closest('[data-stick]') && !e.shiftKey) {
        return this.#stickAction(part);
      }
      if (part) {
        return this.#partAction(part, e);
      }
    }
    if (e.shiftKey || !this.canPan) {
      return this.#marqueeAction(e);
    }
    return {...this.#panAction(), click: () => this.clearSelection()};
  }

  #panAction() {
    if (!this.canPan) {
      return {};
    }
    let schematic = this.schematic;
    let x, y;
    return {
      dragClass: 'panning',
      dragStart: () => {
        x = schematic.translateX;
        y = schematic.translateY;
      },
      drag: (e, start) => {
        schematic.moveTo(
          x + (e.clientX - start.clientX) / pixelsPerMillimeter,
          y + (e.clientY - start.clientY) / pixelsPerMillimeter);
      },
    };
  }

  // Click to select a part, or drag to move all selected parts.
  #partAction(part, e) {
    let wasSelected = this.selection.has(part);
    if (!wasSelected && !e.shiftKey) {
      this.select([part]);
    }
    let move;
    return {
      dragClass: 'moving',
      click: e => {
        if (e.shiftKey) {
          this.#toggleSelected(part);
        } else {
          this.select([part]);
        }
      },
      dragStart: () => {
        if (!this.selection.has(part)) {
          this.select([...this.selection, part]);
        }
        part.releaseButtons();
        move = this.schematic.startMove(this.selectedParts);
      },
      drag: (e, start) => {
        let [dx, dy] = this.#distance(start, e);
        move((x, y) => [x + dx, y + dy], 0);
      },
      dragEnd: () => this.commit(),
      cancel: () => move((x, y) => [x, y], 0),
    };
  }

  // Drag to turn a knob. The knob can turn 270 degrees.
  #knobAction(part, knob) {
    let control = part.controls.find(control => control.key === knob.dataset.knob);
    let original = part.values[control.key];
    let fraction = valueToFraction(control, original);
    let rect = knob.getBoundingClientRect();
    let getAngle = e => Math.atan2(e.clientY - rect.y - rect.height/2, e.clientX - rect.x - rect.width/2) / Math.PI * 180;
    let lastAngle;
    this.select([part]);
    return {
      dragClass: 'moving',
      click: () => {},
      dragStart: (e, start) => lastAngle = getAngle(start),
      drag: e => {
        let angle = getAngle(e);
        let change = (angle - lastAngle + 540) % 360 - 180; // shortest direction
        lastAngle = angle;
        fraction += change / 270;
        part.setValue(control.key, fractionToValue(control, Math.min(Math.max(fraction, 0), 1)));
      },
      dragEnd: () => this.commit(),
      cancel: () => part.setValue(control.key, original),
    };
  }

  // Drag to move a joystick, which goes back to the center when released. A
  // click presses it.
  #stickAction(part) {
    const distance = 6; // millimeters from the center to the edge
    const pressTime = 200; // milliseconds
    this.select([part]);
    let center = () => {
      part.setValue('x', 0);
      part.setValue('y', 0);
      this.commit();
    };
    return {
      dragClass: 'moving',
      click: () => {
        part.sendInput('press');
        setTimeout(() => part.sendInput('release'), pressTime);
      },
      drag: (e, start) => {
        let [dx, dy] = this.#distance(start, e);
        // Undo the rotation of the part.
        let r = -part.data.rotation / 180 * Math.PI;
        let x = (dx * Math.cos(r) - dy * Math.sin(r)) / distance;
        let y = (dx * Math.sin(r) + dy * Math.cos(r)) / distance;
        let length = Math.max(Math.hypot(x, y), 1);
        part.setValue('x', Math.round(x / length * 100));
        part.setValue('y', Math.round(-y / length * 100));
      },
      dragEnd: center,
      cancel: center,
    };
  }

  // Click to select a wire, or drag it to add a bend.
  #wireAction(wire) {
    let bend;
    return {
      dragClass: 'moving',
      click: e => {
        if (e.shiftKey) {
          this.#toggleSelected(wire);
        } else {
          this.select([wire]);
        }
      },
      dragStart: (e, start) => {
        this.select([wire]);
        bend = this.#bendAction(wire, wire.addBend(this.schematic.schematicPosition(start)));
        bend.dragStart();
      },
      drag: e => bend.drag(e),
      dragEnd: () => this.commit(),
      cancel: () => wire.removeBend(bend.index),
    };
  }

  // Drag to move an existing bend.
  #bendAction(wire, index) {
    let original;
    return {
      index: index,
      dragClass: 'moving',
      dragStart: () => original = wire.data.points[index],
      drag: e => wire.setBend(index, this.schematic.schematicPosition(e)),
      dragEnd: () => this.commit(),
      cancel: () => wire.setBend(index, original),
    };
  }

  // The circles that are visible on a selected wire.
  #handleAction(wire, dataset) {
    if (dataset.index !== undefined) {
      return this.#bendAction(wire, parseInt(dataset.index));
    }
    let pin = wire[dataset.side];
    let otherPin = dataset.side === 'from' ? wire.to : wire.from;
    return {
      // The handle covers the pin, so act as if the pin was clicked.
      click: e => this.#startWire(pin, e),
      // Connect this side to a different pin.
      dragStart: e => {
        let points = [...(wire.data.points || [])];
        if (dataset.side === 'from') {
          points.reverse();
        }
        this.#startWire(otherPin, e, {color: wire.data.color, points});
        this.replacedWire = wire;
        wire.element.classList.add('replaced');
        this.#setHint('Drop on a pin to reconnect the wire');
      },
      drag: () => {},
      dragEnd: e => this.#placeWire(e),
      cancel: () => this.cancelWire(),
    };
  }

  // Drag to select everything inside a rectangle.
  #marqueeAction(e) {
    let rect;
    let initial = e.shiftKey ? [...this.selection] : [];
    return {
      dragClass: 'marquee',
      click: e => {
        if (!e.shiftKey) {
          this.clearSelection();
        }
      },
      dragStart: () => {
        rect = createSVG('rect', 'marquee-area');
        this.simulator.schematicWrapperElement.append(rect);
      },
      drag: (e, start) => {
        let [x1, y1] = this.schematic.schematicPosition(start);
        let [x2, y2] = this.schematic.schematicPosition(e);
        let area = {
          left: Math.min(x1, x2), right: Math.max(x1, x2),
          top: Math.min(y1, y2), bottom: Math.max(y1, y2),
        };
        let [left, top] = this.schematic.toPixels(area.left, area.top);
        let [right, bottom] = this.schematic.toPixels(area.right, area.bottom);
        rect.setAttribute('x', left);
        rect.setAttribute('y', top);
        rect.setAttribute('width', right - left);
        rect.setAttribute('height', bottom - top);
        this.select([...initial, ...this.schematic.itemsInArea(area)]);
      },
      dragEnd: () => rect.remove(),
      cancel: () => rect.remove(),
    };
  }

  // Distance between two events in the schematic, in millimeters.
  #distance(start, end) {
    let scale = pixelsPerMillimeter * this.schematic.scale;
    return [(end.clientX - start.clientX) / scale, (end.clientY - start.clientY) / scale];
  }

  #pointerMove(e) {
    if (this.touches.has(e.pointerId)) {
      let before = [...this.touches.values()];
      this.touches.set(e.pointerId, e);
      if (before.length === 2 && this.canZoom && this.canPan) {
        this.#pinch(before, [...this.touches.values()]);
        return;
      }
    }
    if (!this.schematic?.parts || !e.isPrimary) {
      return;
    }
    if (this.svg.contains(e.target)) {
      if (!this.press) {
        this.root.classList.toggle('over-control', !!this.#findControl(e));
      }
      this.cursor = this.schematic.schematicPosition(e);
    }

    let press = this.press;
    if (press && e.pointerId === press.start.pointerId) {
      const threshold = e.pointerType === 'touch' ? 8 : 4; // pixels
      if (!press.dragging && press.drag && Math.hypot(e.clientX - press.start.clientX, e.clientY - press.start.clientY) >= threshold) {
        press.dragging = true;
        if (press.dragClass) {
          this.root.classList.add(press.dragClass);
        }
        press.dragStart?.(e, press.start);
      }
      if (press.dragging) {
        press.drag(e, press.start);
      }
    }
    if (this.wire && !this.root.classList.contains('panning')) {
      this.#moveWire(e);
    }
  }

  // Zoom and pan using two fingers.
  #pinch(before, after) {
    let measure = ([a, b]) => ({
      distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
      center: this.schematic.cursorPosition({
        clientX: (a.clientX + b.clientX) / 2,
        clientY: (a.clientY + b.clientY) / 2,
      }),
    });
    let from = measure(before);
    let to = measure(after);
    this.schematic.moveTo(
      this.schematic.translateX + to.center[0] - from.center[0],
      this.schematic.translateY + to.center[1] - from.center[1]);
    this.schematic.zoom(to.distance / Math.max(from.distance, 1), ...to.center);
  }

  #pointerUp(e) {
    this.touches.delete(e.pointerId);
    let press = this.press;
    if (!press || e.pointerId !== press.start.pointerId) {
      return;
    }
    this.#endPress();
    if (press.dragging) {
      press.dragEnd?.(e);
    } else {
      press.click?.(e);
    }
  }

  #pointerCancel(e) {
    this.touches.delete(e.pointerId);
    if (e.pointerId === this.press?.start.pointerId) {
      this.#cancelPress();
    }
  }

  #endPress() {
    if (this.press?.dragClass) {
      this.root.classList.remove(this.press.dragClass);
    }
    this.press = null;
  }

  // Stop dragging, and undo what was changed by it.
  #cancelPress() {
    let press = this.press;
    this.#endPress();
    if (press?.dragging) {
      press.cancel?.();
    }
  }

  #doubleClick(e) {
    let handle = e.target.closest('.wire-handle');
    if (handle?.dataset.index !== undefined && this.canEdit) {
      let wire = svgObjects.get(handle);
      wire.removeBend(parseInt(handle.dataset.index));
      this.commit();
    }
  }

  // Drawing wires

  // Start drawing a wire from the given pin.
  #startWire(pin, e, data = {}) {
    this.clearSelection();
    this.wire = new Wire(this.schematic, pin, null, {points: [], ...data});
    if (!data.color) {
      this.wire.setColor(this.#chooseColor(pin, null));
    }
    this.root.classList.add('adding-wire');
    pin.element.classList.add('wire-source');
    this.schematic.wireGroup.append(this.wire.element);
    this.#setHint('Click a pin to connect, or empty space to add a bend. Esc to cancel');
    this.#moveWire(e);
  }

  // Pick the color for a new wire.
  #chooseColor(from, to) {
    let kinds = [from, to].map(pin => pin?.kind);
    if (kinds.includes('ground')) {
      return 'black';
    } else if (kinds.includes('power')) {
      return 'red';
    }
    return signalColors[this.schematic.wires.length % signalColors.length];
  }

  // Let the end of the new wire follow the pointer, or snap to a nearby pin.
  #moveWire(e) {
    let pin = this.schematic.findPinNear(e);
    let position = this.schematic.schematicPosition(e);
    if (e.shiftKey) {
      // Only allow horizontal, vertical, and diagonal lines.
      let [x, y] = this.wire.data.points.at(-1) || this.schematic.toMillimeters(...this.wire.from.getCoords());
      let step = Math.PI / 4;
      let angle = Math.round(Math.atan2(position[1] - y, position[0] - x) / step) * step;
      let length = (position[0] - x) * Math.cos(angle) + (position[1] - y) * Math.sin(angle);
      position = [x + Math.cos(angle) * length, y + Math.sin(angle) * length];
    }
    this.wire.cursor = position;
    this.wire.target = pin !== this.wire.from ? pin : null;
    this.#setTargetPin(pin);
    this.wire.update();
  }

  #setTargetPin(pin) {
    if (pin === this.targetPin) {
      return;
    }
    if (this.targetPin) {
      this.targetPin.element.classList.remove('wire-target');
      this.targetPin.hideTooltip();
    }
    this.targetPin = pin;
    if (pin) {
      pin.element.classList.add('wire-target');
      pin.showTooltip();
    }
    this.root.classList.toggle('wire-invalid', !!pin && pin !== this.wire.from && !this.#canConnect(pin));
  }

  // Whether the wire that's being drawn can be connected to this pin.
  #canConnect(pin) {
    let existing = this.schematic.findWire(this.wire.from, pin);
    return pin !== this.wire.from && (!existing || existing === this.replacedWire);
  }

  // Connect the new wire to the pin at the pointer, or add a bend if there is
  // no pin.
  #placeWire(e) {
    this.#moveWire(e);
    let wire = this.wire;
    let pin = this.targetPin;
    if (!pin && !this.replacedWire) {
      wire.data.points.push(wire.cursor.map(roundMM));
      wire.update();
      return;
    }
    if (pin === wire.from || (!pin && this.replacedWire)) {
      this.cancelWire();
      return;
    }
    if (!this.#canConnect(pin)) {
      if (this.replacedWire) {
        this.cancelWire();
      }
      return; // these pins are already connected
    }

    let replaced = this.replacedWire;
    let data = {
      from: wire.from.id,
      to: pin.id,
      color: replaced ? wire.data.color : this.#chooseColor(wire.from, pin),
    };
    if (wire.data.points.length) {
      data.points = wire.data.points;
    }
    this.cancelWire();
    if (replaced) {
      this.schematic.removeItems([replaced]);
    }
    this.select([this.schematic.addWire(data)]);
    this.commit();
  }

  // Stop drawing the current wire, if there is one.
  cancelWire() {
    if (!this.wire) {
      return;
    }
    this.#setTargetPin(null);
    this.wire.from.element.classList.remove('wire-source');
    this.wire.detach();
    this.wire = null;
    this.replacedWire?.element.classList.remove('replaced');
    this.replacedWire = null;
    this.root.classList.remove('adding-wire');
    this.#setHint('');
  }

  // Keyboard input

  #keyDown(e) {
    if (newPart && (e.key === 'Escape' || e.key === 'Delete')) {
      // Cancel the creation of a new part.
      e.preventDefault();
      newPart.remove();
      return;
    }

    // Check whether this key is meant for this schematic.
    if (e.defaultPrevented || !this.schematic?.parts || this.root.classList.contains('no-schematic') || e.altKey) {
      return;
    }
    if (e.target === document.body ? activeEditor && activeEditor !== this : !this.root.contains(e.target)) {
      return;
    }
    if (e.target.closest('input:not([type=range]), textarea, select, [contenteditable=true]')) {
      return;
    }
    if (e.target.closest('input') && /^(Arrow|Page|Home|End)/.test(e.key)) {
      return; // moves the slider
    }
    let ctrl = e.ctrlKey || e.metaKey;
    let inPanel = !!e.target.closest('.panels');
    let key = e.key.length === 1 ? e.key.toLowerCase() : e.key;

    if (!ctrl && this.schematic.findButton(e.key)) {
      return; // this key presses a button on the board
    }
    if (ctrl ? this.#handleShortcut(key, e, inPanel) : this.#handlePlainKey(key, e, inPanel)) {
      e.preventDefault();
    }
  }

  // Handle a key combined with ctrl (or command). Returns whether it was used.
  #handleShortcut(key, e, inPanel) {
    if (inPanel) {
      return false; // for example, to copy text from the terminal
    }
    if (key === 'z') {
      e.shiftKey ? this.redo() : this.undo();
    } else if (key === 'y') {
      this.redo();
    } else if (key === 'd') {
      this.duplicate();
    } else if (key === 'a' && this.svg.contains(e.target)) {
      if (this.canEdit) {
        this.cancelWire();
        this.select(this.schematic.allItems());
      }
    } else if (key === 'c' && window.getSelection().isCollapsed) {
      let copy = this.#copySelection();
      if (!copy.parts.length) {
        return false;
      }
      clipboard = copy;
    } else if (key === 'x' && window.getSelection().isCollapsed) {
      let copy = this.#copySelection();
      if (!copy.parts.length) {
        return false;
      }
      clipboard = copy;
      this.deleteSelection();
    } else if (key === 'v' && clipboard) {
      this.#paste();
    } else {
      return false;
    }
    return true;
  }

  // Handle a key without ctrl. Returns whether it was used.
  #handlePlainKey(key, e, inPanel) {
    const arrows = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    if (key === 'Escape') {
      if (this.press?.dragging) {
        this.#cancelPress();
      } else if (this.wire) {
        this.cancelWire();
      } else {
        this.clearSelection();
      }
    } else if (key === 'Delete' || key === 'Backspace') {
      if (this.wire && !this.replacedWire) {
        // Remove the last bend, or the entire wire if there are none.
        if (key === 'Backspace' && this.wire.data.points.pop()) {
          this.wire.update();
        } else {
          this.cancelWire();
        }
      } else if (!this.press?.dragging) {
        this.deleteSelection();
      }
    } else if (key === 'r' && !this.press?.dragging) {
      this.rotate(e.shiftKey ? -45 : 45);
    } else if (key in arrows && !inPanel && !this.press) {
      let [x, y] = arrows[key];
      let parts = this.selectedParts;
      if (parts.length && this.canEdit) {
        let distance = e.shiftKey ? 5 : 1; // millimeters
        this.schematic.startMove(parts)((px, py) => [px + x * distance, py + y * distance], 0);
        this.commit('nudge');
      } else if (this.canPan) {
        this.schematic.moveTo(this.schematic.translateX - x * 10, this.schematic.translateY - y * 10);
      }
    } else if ((key === '+' || key === '=') && this.canZoom) {
      this.schematic.zoom(1.25, 0, 0);
    } else if (key === '-' && this.canZoom) {
      this.schematic.zoom(1/1.25, 0, 0);
    } else if (key === '0' && this.canZoom) {
      this.schematic.resetView();
    } else if (key === 'f' && this.canZoom) {
      this.schematic.zoomToFit();
    } else {
      return false;
    }
    return true;
  }
}

class Schematic {
  constructor(simulator, root, state) {
    this.simulator = simulator;
    this.root = root;
    this.state = state;
    this.schematic = root.querySelector('.schematic');
    this.propertiesContainer = root.querySelector('.panel-properties .content');
    this.powerContainer = root.querySelector('.panel-power .power-table');
    this.setSpeed(1);
    this.scale = 1; // initial scale (1mm in SVG is ~1mm on screen)
    this.translateX = 0; // initial translation (before scaling)
    this.translateY = 0;
    this.pressedKeys = {};
    this.wires = [];
    this.wireGroup = this.schematic.querySelector('.schematic-wires');

    // Previous states of the schematic, as JSON strings.
    this.undoStack = [];
    this.redoStack = [];
    this.snapshot = null; // current state
    this.mergeKey = undefined;
  }

  // getPin returns a pin object based on a given ID (such as main.D13).
  getPin(id) {
    let pos = id.lastIndexOf('.');
    if (pos < 0) {
      throw new Error('invalid pin ID');
    }
    return this.parts.get(id.slice(0, pos)).pins[id.slice(pos+1)];
  }

  // Remove and redraw all the SVG parts from scratch.
  async refresh() {
    // Load all the parts in parallel!
    let promises = [];
    for (let data of this.state.parts) {
      promises.push(Part.load(data, this));
    }
    let parts = await Promise.all(promises);

    // Remove existing SVG elements.
    let selection = this.simulator.schematicEditor.beforeRefresh();
    let tooltip = this.simulator.tooltip;
    tooltip.remove(tooltip.object);
    let partsGroup = this.schematic.querySelector('.schematic-parts');
    partsGroup.innerHTML = '';
    this.wireGroup.innerHTML = '';

    // Put SVGs in the schematic.
    this.refreshCount = (this.refreshCount || 0) + 1;
    this.parts = new Map();
    let hasParts = false;
    let top = 0;
    let bottom = 0;
    for (let part of parts) {
      this.addPart(part);

      // Calculate the minimum area needed for all the parts in the schematic to
      // be visible.
      // Add a spacing of 2.5mm (~10px) so that the board has a bit of spacing
      // around it.
      if (part.rootElement) {
        hasParts = true;
        let height = parseUnitMM(part.height);
        top    = Math.min(top,    part.data.y-height/2 - 2.5);
        bottom = Math.max(bottom, part.data.y+height/2 + 2.5);
      }
    }

    // Set the height of the schematic.
    this.root.classList.toggle('no-schematic', !hasParts);
    if (hasParts) {
      let distance = Math.max(bottom*2, -top*2);
      this.schematic.style.height = distance + 'mm';
    } else {
      this.simulator.root.querySelector('.panel-tab-terminal').click();
    }

    // Workaround for Chrome positioning bug and Firefox rendering bug.
    this.simulator.fixPartsLocation();

    // Create wires.
    this.wires = [];
    for (let config of this.state.wires) {
      let from = this.getPin(config.from);
      let to = this.getPin(config.to);
      if (!from) {
        console.error('could not find "from" pin for wire:', config.from);
        continue;
      }
      if (!to) {
        console.error('could not find "to" pin for wire:', config.to);
        continue;
      }
      this.#createWire(from, to, config);
    }
    this.#updateView();
    this.updateWires();

    if (this.snapshot === null) {
      this.snapshot = this.#takeSnapshot();
    }
    this.simulator.schematicEditor.afterRefresh(selection);
  }

  // Create a wire in the UI only.
  #createWire(from, to, data) {
    let wire = new Wire(this, from, to, data);
    this.wires.push(wire);
    this.wireGroup.appendChild(wire.element);
    return wire;
  }

  // Add a new wire everywhere: to the UI, the saved state, and the running
  // circuit.
  addWire(data) {
    let wire = this.#createWire(this.getPin(data.from), this.getPin(data.to), data);
    wire.update();
    this.state.wires.push(data);
    this.simulator.postMessage({
      type: 'add',
      wires: [{from: data.from, to: data.to}],
    });
    return wire;
  }

  // Add a part that's already visible to the saved state and the running
  // circuit.
  connectPart(part, data) {
    let [parts, wires] = part.workerConfigRecursive();
    this.simulator.postMessage({
      type: 'add',
      parts: parts,
      wires: wires,
    });
    this.state.parts.push(data);
  }

  // Load and add multiple parts and wires. Returns false if the schematic was
  // replaced while loading the parts.
  async addItems(partsData, wiresData) {
    let refreshCount = this.refreshCount;
    let parts = await Promise.all(partsData.map(data => Part.load(data, this)));
    if (this.simulator.schematic !== this || this.refreshCount !== refreshCount) {
      return false;
    }
    for (let part of parts) {
      this.addPart(part);
      this.connectPart(part, part.data);
    }
    for (let data of wiresData) {
      this.addWire(data);
    }
    return true;
  }

  // Remove the given parts and wires everywhere: from the UI, the saved state,
  // and the running circuit.
  removeItems(items) {
    let wires = new Set(items.filter(item => item instanceof Wire));
    let parts = items.filter(item => item instanceof Part);
    for (let part of parts) {
      for (let pin of Object.values(part.pins)) {
        pin.wires.forEach(wire => wires.add(wire));
      }
    }
    let message = {type: 'remove', parts: [], wires: []};
    for (let wire of wires) {
      wire.detach();
      message.wires.push({from: wire.from.id, to: wire.to.id});
    }
    this.wires = this.wires.filter(wire => !wires.has(wire));
    let removedData = new Set([...wires].map(wire => wire.data));
    this.state.wires = this.state.wires.filter(data => !removedData.has(data));
    for (let part of parts) {
      part.remove(message);
    }
    this.simulator.postMessage(message);
  }

  // Whether this part or wire is (still) part of the schematic.
  contains(item) {
    return item instanceof Wire ? this.wires.includes(item) : this.parts.get(item.id) === item;
  }

  // Return all parts and wires that can be selected.
  allItems() {
    return [...[...this.parts.values()].filter(part => part.container), ...this.wires];
  }

  // Return the parts that are at least partially inside this area (in
  // millimeters), and the wires between them.
  itemsInArea(area) {
    let parts = [...this.parts.values()].filter(part => {
      if (!part.container) {
        return false;
      }
      let {width, height} = part.boundingSize();
      return part.data.x + width/2 > area.left && part.data.x - width/2 < area.right &&
        part.data.y + height/2 > area.top && part.data.y - height/2 < area.bottom;
    });
    let wires = this.wires.filter(wire => parts.includes(wire.from.part) && parts.includes(wire.to.part));
    return [...parts, ...wires];
  }

  // Prepare to move parts, together with the bends of the wires between them.
  // The returned function moves them relative to where they are now, and can be
  // called repeatedly.
  startMove(parts) {
    let partPositions = parts.map(part => ({part, x: part.data.x, y: part.data.y, rotation: part.data.rotation}));
    let bends = this.wires
      .filter(wire => wire.data.points && parts.includes(wire.from.part) && parts.includes(wire.to.part))
      .map(wire => ({wire, points: wire.data.points}));
    return (transform, angle) => {
      for (let {part, x, y, rotation} of partPositions) {
        [part.data.x, part.data.y] = transform(x, y);
        part.data.rotation = (rotation + angle) % 360;
        part.updatePosition();
      }
      for (let {wire, points} of bends) {
        wire.data.points = points.map(([x, y]) => transform(x, y).map(roundMM));
      }
      this.updateWires(parts);
    };
  }

  // Undo history

  #takeSnapshot() {
    return JSON.stringify({parts: this.state.parts, wires: this.state.wires});
  }

  recordHistory(mergeKey) {
    const maxSteps = 100;
    const mergeTime = 1000; // milliseconds
    let snapshot = this.#takeSnapshot();
    if (snapshot === this.snapshot) {
      return;
    }
    let now = Date.now();
    if (!mergeKey || mergeKey !== this.mergeKey || now - this.lastRecorded > mergeTime) {
      this.undoStack.push(this.snapshot);
      this.undoStack.splice(0, this.undoStack.length - maxSteps);
    }
    this.redoStack = [];
    this.snapshot = snapshot;
    this.mergeKey = mergeKey;
    this.lastRecorded = now;
  }

  // Change the schematic to match an earlier snapshot, without restarting the
  // program. Returns false if that isn't possible right now.
  async applySnapshot(snapshot) {
    let {parts, wires} = JSON.parse(snapshot);
    let partsData = new Map(parts.map(data => [data.id, data]));
    let wireKey = data => data.from + ' ' + data.to;
    let wiresData = new Map(wires.map(data => [wireKey(data), data]));

    // Add missing parts first, because loading them can fail.
    if (!await this.addItems(parts.filter(data => !this.parts.has(data.id)), [])) {
      return false;
    }
    this.removeItems([
      ...this.wires.filter(wire => !wiresData.has(wireKey(wire.data))),
      ...[...this.parts.values()].filter(part => part.container && !partsData.has(part.id)),
    ]);

    for (let [id, {x, y, rotation, values}] of partsData) {
      let part = this.parts.get(id);
      Object.assign(part.data, {x, y, rotation});
      part.updatePosition();
      for (let {key} of part.controls) {
        if (values[key] !== part.values[key]) {
          part.setValue(key, values[key]);
        }
      }
    }
    for (let wire of this.wires) {
      let key = wireKey(wire.data);
      wire.setData(wiresData.get(key));
      wiresData.delete(key);
    }
    for (let data of wiresData.values()) {
      this.addWire(data);
    }
    this.updateWires();
    return true;
  }

  addPart(part) {
    this.parts.set(part.id, part);
    part.createSubParts();
    for (let [id, subpart] of Object.entries(part.subparts)) {
      this.parts.set(id, subpart);
    }
    if (part.rootElement) {
      let partsGroup = this.schematic.querySelector('.schematic-parts');
      partsGroup.appendChild(part.createElement(this.schematic));
    }
  }

  // Find the button that is pressed using this key, if there is one.
  findButton(key) {
    if (key.length === 1) {
      key = key.toUpperCase(); // probably a key like 'A'
    }
    for (let part of this.parts.values()) {
      if (part.config.type === 'pushbutton' && part.config.key === key) {
        return part;
      }
    }
  }

  // Handle keyboard input and emulate these keys as physical keys.
  handleKey(e, pressed) {
    let part = this.parts && this.findButton(e.key);
    if (!part) {
      return;
    }
    let key = part.config.key;
    if (pressed && this.pressedKeys[key] === part.id) {
      // Repeat key (held down), ignore this event.
      return;
    }
    this.simulator.postMessage({
      type: 'input',
      id: part.id,
      event: pressed ? 'press' : 'release',
    });
    if (pressed) {
      this.pressedKeys[key] = part.id;
    } else {
      delete this.pressedKeys[key];
    }
  }

  // Release all pressed keys when the schematic loses focus.
  handleBlur() {
    for (let [key, partId] of Object.entries(this.pressedKeys)) {
      this.simulator.postMessage({
        type: 'input',
        id: partId,
        event: 'released',
      });
      delete this.pressedKeys[key];
    }
  }

  // Convert a mouse event into a logical cursor position (in millimeters from
  // the center of the schematic view, before translating/scaling).
  cursorPosition(e) {
    let schematicRect = this.simulator.schematicRect;
    let cursorX = ((e.clientX - schematicRect.left) - schematicRect.width/2) / pixelsPerMillimeter;
    let cursorY = ((e.clientY - schematicRect.top) - schematicRect.height/2) / pixelsPerMillimeter;
    return [cursorX, cursorY];
  }

  // Convert a mouse event into a position in the schematic, in millimeters.
  schematicPosition(e) {
    let [cursorX, cursorY] = this.cursorPosition(e);
    return [
      (cursorX - this.translateX) / this.scale,
      (cursorY - this.translateY) / this.scale,
    ];
  }

  // Convert a position in the schematic to pixels from the center of the view.
  toPixels(x, y) {
    return [
      (x * this.scale + this.translateX) * pixelsPerMillimeter,
      (y * this.scale + this.translateY) * pixelsPerMillimeter,
    ];
  }

  // The reverse of toPixels.
  toMillimeters(x, y) {
    return [
      (x / pixelsPerMillimeter - this.translateX) / this.scale,
      (y / pixelsPerMillimeter - this.translateY) / this.scale,
    ];
  }

  // Return the pin closest to the pointer, or null if there is none nearby.
  findPinNear(e) {
    let rect = this.simulator.schematicRect;
    let x = e.clientX - rect.x - rect.width/2;
    let y = e.clientY - rect.y - rect.height/2;
    let distance = Math.max(e.pointerType === 'touch' ? 20 : 10, 1.5 * this.scale * pixelsPerMillimeter);
    let nearest = null;
    for (let part of this.parts.values()) {
      for (let pin of Object.values(part.pins)) {
        let [pinX, pinY] = pin.getCoords();
        let pinDistance = Math.hypot(pinX - x, pinY - y);
        if (pinDistance < distance) {
          distance = pinDistance;
          nearest = pin;
        }
      }
    }
    return nearest;
  }

  // Return the visible area of the schematic, in millimeters.
  #visibleArea() {
    let rect = this.simulator.schematicRect;
    return {
      x: -this.translateX / this.scale,
      y: -this.translateY / this.scale,
      width: rect.width / pixelsPerMillimeter / this.scale,
      height: rect.height / pixelsPerMillimeter / this.scale,
    };
  }

  // Find the position closest to the center of the visible area where the part
  // doesn't overlap other parts. Prefer positions that are entirely visible.
  findFreePosition(part) {
    const margin = 4; // space between parts
    const step = 4;
    let area = this.#visibleArea();
    let size = part.boundingSize();
    let others = [];
    for (let other of this.parts.values()) {
      if (!other.parent && other.rootElement) {
        others.push({x: other.data.x, y: other.data.y, ...other.boundingSize()});
      }
    }
    let isFree = (x, y) => others.every(other =>
      Math.abs(x - other.x) >= (size.width + other.width) / 2 + margin ||
      Math.abs(y - other.y) >= (size.height + other.height) / 2 + margin);
    let isVisible = (x, y) =>
      Math.abs(x - area.x) <= (area.width - size.width) / 2 - margin/2 &&
      Math.abs(y - area.y) <= (area.height - size.height) / 2 - margin/2;

    let fallback = null;
    for (let radius = 0; radius < 1000; radius += step) {
      let count = Math.max(1, Math.ceil(2 * Math.PI * radius / step));
      for (let i = 0; i < count; i++) {
        let angle = 2 * Math.PI * i / count;
        let x = area.x + Math.cos(angle) * radius;
        let y = area.y + Math.sin(angle) * radius;
        if (!isFree(x, y)) {
          continue;
        }
        if (isVisible(x, y)) {
          return [x, y];
        }
        fallback = fallback || [x, y];
      }
      if (fallback && radius > Math.hypot(area.width, area.height) / 2) {
        break; // nothing beyond this radius is visible
      }
    }
    return fallback || [area.x, area.y];
  }

  // Zoom out until the entire part is visible.
  zoomToShow(part) {
    let area = this.#visibleArea();
    let size = part.boundingSize();
    let factor = Math.min(1,
      area.width / 2 / (Math.abs(part.data.x - area.x) + size.width/2 + 2),
      area.height / 2 / (Math.abs(part.data.y - area.y) + size.height/2 + 2));
    if (factor < 1) {
      this.zoom(factor, 0, 0);
    }
  }

  // Show all parts and wires, as large as possible.
  zoomToFit() {
    const margin = 5; // millimeters
    const maxScale = 4;
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    let include = (x, y, width, height) => {
      left = Math.min(left, x - width/2);
      right = Math.max(right, x + width/2);
      top = Math.min(top, y - height/2);
      bottom = Math.max(bottom, y + height/2);
    };
    for (let part of this.parts.values()) {
      if (part.container) {
        let {width, height} = part.boundingSize();
        include(part.data.x, part.data.y, width, height);
      }
    }
    for (let wire of this.wires) {
      for (let [x, y] of wire.data.points || []) {
        include(x, y, 0, 0);
      }
    }
    let {width, height} = this.simulator.schematicRect;
    if (this.root.querySelector('.schematic-tools')) {
      height -= 90; // space for the buttons at the top and bottom
    }
    this.scale = Math.min(maxScale,
      width / pixelsPerMillimeter / (right - left + margin*2),
      height / pixelsPerMillimeter / (bottom - top + margin*2));
    this.moveTo(-(left + right) / 2 * this.scale, -(top + bottom) / 2 * this.scale);
  }

  // Go back to the initial zoom level and position.
  resetView() {
    this.scale = 1;
    this.moveTo(0, 0);
  }

  // Increase or decrease the scale factor with the given amount.
  zoom(factor, cursorX, cursorY) {
    let newScale = this.scale * factor; // apply scale
    newScale = Math.min(Math.max(this.scale * factor, 0.1), 50); // limit zoom amount
    if (newScale !== this.scale) {
      // Calculate distance between schematic center point and cursor, in
      // pre-scaled millimeters.
      let cursorDiffX = cursorX - this.translateX;
      let cursorDiffY = cursorY - this.translateY;
      // Calculate the change in distance between the schematic center point and
      // the cursor, before and after zooming.
      let diffX = ((cursorDiffX * this.scale) - (cursorDiffX * newScale)) / this.scale;
      let diffY = ((cursorDiffY * this.scale) - (cursorDiffY * newScale)) / this.scale;
      // Apply the new scale (pan+zoom).
      this.translateX += diffX;
      this.translateY += diffY;
      this.scale = newScale;
      this.#repositionParts();
    }
  }

  // Move (pan) the schematic to the new location.
  moveTo(translateX, translateY) {
    this.translateX = translateX;
    this.translateY = translateY;
    this.#repositionParts();
  }

  // Move parts to a new location if needed.
  #repositionParts() {
    // Update all parts (except for subparts).
    // This is done all at once (without updating wires for each part) so that
    // we don't force a reflow.
    for (let part of this.parts.values()) {
      if (!part.parent) {
        part.updatePosition();
      }
    }
    this.#updateView();
    this.updateWires();
  }

  // Let the styles match the current zoom level and position.
  #updateView() {
    // Distance between the dots in the background, which is 5mm unless they
    // would be too close together or too far apart.
    let gridSize = 5 * this.scale * pixelsPerMillimeter;
    gridSize *= 2 ** -Math.round(Math.log2(gridSize / 20));
    let style = this.schematic.style;
    style.setProperty('--schematic-scale', this.scale);
    style.setProperty('--grid-size', gridSize + 'px');
    style.setProperty('--grid-x', this.translateX * pixelsPerMillimeter + 'px');
    style.setProperty('--grid-y', this.translateY * pixelsPerMillimeter + 'px');
    this.simulator.schematicEditor.updateTools();
  }

  // Redraw the wires connected to the given parts, or all wires.
  updateWires(parts) {
    let wires = new Set();
    for (let part of parts || this.parts.values()) {
      for (let pin of Object.values(part.pins)) {
        pin.wires.forEach(wire => wires.add(wire));
      }
    }
    // Calculate new locations. This forces a single reflow.
    for (let wire of wires) {
      wire.calculate();
    }
    this.simulator.tooltip.calculatePosition();
    // Apply new locations. This only sets properties, so doesn't cause a
    // reflow.
    for (let wire of wires) {
      wire.apply();
    }
    this.simulator.tooltip.updatePosition();
    this.simulator.schematicEditor.controlPanel.updatePosition();
  }

  // Create a 'config' struct with a flattened view of the schematic, to be sent
  // to the worker.
  configForWorker() {
    let config = {
      parts: [],
      wires: [],
    };
    for (let [id, part] of this.parts.entries()) {
      // The main part is the part running the code.
      if (id === 'main') {
        config.mainPart = 'main.' + part.config.mainPart;
      }

      // Add this part.
      config.parts.push(part.workerConfig());

      // Add internal wires. Think of them as copper traces on a board.
      for (let wire of part.config.wires || []) {
        config.wires.push({
          from: id + '.' + wire.from,
          to: id + '.' + wire.to,
        });
      }
    }

    // Wires manually added in the schematic.
    for (let wire of this.wires) {
      config.wires.push({
        from: wire.from.id,
        to: wire.to.id,
      });
    }

    return config;
  }

  // setProperties sets the list of part properties to the bottom "properties"
  // panel.
  setProperties(properties) {
    this.propertiesContainer.innerHTML = '';

    this.propertyElements = {};
    for (let property of properties) {
      // Add property name (usually the device name).
      let nameEl = document.createElement('div');
      this.propertiesContainer.appendChild(nameEl);
      nameEl.textContent = property.humanName + ':';

      // Add value of property.
      let valueEl = document.createElement('div');
      this.propertiesContainer.appendChild(valueEl);
      if (property.type === 'text') {
        // Simple text property.
        this.propertyElements[property.id] = {text: valueEl};
      } else if (property.type === 'ledstrip') {
        // Display the colors of this LED strip.
        let header = document.createElement('div');
        valueEl.classList.add('ledstrip');
        valueEl.appendChild(header);
        for (let color of property.colors) {
          let colorHeader = document.createElement('div');
          colorHeader.textContent = color.title+':';
          header.appendChild(colorHeader);
        }

        // Add information for each LED.
        let stripElements = [];
        for (let i=0; i<property.length; i++) {
          let el = document.createElement('div');
          valueEl.appendChild(el);
          let ledElements = [];
          for (let color of property.colors) {
            let channelEl = document.createElement('div');
            channelEl.classList.add('ledstrip-channel');
            el.appendChild(channelEl);
            ledElements.push(channelEl);
          }
          stripElements.push(ledElements);
        }
        this.propertyElements[property.id] = {
          colors: property.colors,
          ledstrip: stripElements,
        };
      } else {
        console.warn('unknown property type:', property.type);
      }
    }
  }

  // Update the power tab at the bottom, replace all values with the new tree.
  setPower(tree) {
    this.powerContainer.innerHTML = '<div></div><div>now</div><div>maximum</div><div>average</div>';

    this.powerElements = {};
    this.#addPowerNodes(tree, null, 0);
  }

  // Recursively add data rows to the power consumption tree view.
  #addPowerNodes(tree, parent, indent) {
    let rows = [];
    for (let i=0; i < tree.length; i++) {
      // Calculate some hacky tree symbols. This probably needs to be replaced
      // with a nice CSS tree view at some point.
      let node = tree[i];
      let prefix = '';
      if (indent > 0) {
        prefix = i == tree.length-1 ? '└ ' : '├ ';
      }

      // Add name.
      let nameEl = document.createElement('div');
      nameEl.textContent = prefix + node.node.humanName + ':';
      this.powerContainer.appendChild(nameEl);

      // Add current power consumption.
      let valueEl = document.createElement('div');
      valueEl.textContent = '?';
      this.powerContainer.appendChild(valueEl);

      // Add maximum power consumption since start.
      let maxEl = document.createElement('div');
      maxEl.textContent = '?';
      this.powerContainer.appendChild(maxEl);

      // Add average power consumption since start.
      let avgEl = document.createElement('div');
      avgEl.textContent = '?';
      this.powerContainer.appendChild(avgEl);

      // Keep track of them so we can show new values coming from the
      // simulation.
      let row = {
        parent: parent,
        element: valueEl,
        elementMax: maxEl,
        elementAvg: avgEl,
      };
      this.powerElements[node.node.id] = row;
      rows.push(row)

      // Put children in the tree view.
      if (node.children) {
        row.children = this.#addPowerNodes(node.children, row, indent+1);
      }
    }
    return rows;
  }

  // Update a (sub)part in the UI with the given updates coming from the web
  // worker that's running the simulated program.
  update(updates) {
    for (let update of updates) {
      let part = this.parts.get(update.id);

      // LED strips, like typical WS2812 strips.
      if (update.ledstrip) {
        for (let i=0; i<part.leds.length; i++) {
          let properties = update.ledstrip[i];
          part.leds[i].style.setProperty('--color', properties.color);
          part.leds[i].style.setProperty('--shadow', properties.shadow);
        }
      }

      // Displays of various sorts that render to a canvas element.
      if (update.canvas) {
        // TODO: do the createImageBitmap in the web worker.
        let imageData = new ImageData(update.canvas, part.config.width, part.config.height);
        createImageBitmap(imageData).then(bitmap => {
          part.context.drawImage(bitmap, 0, 0);
          bitmap.close();
        });
      }

      if (update.sound) {
        this.simulator.sound.set(update.id, update.sound);
      }

      if (update.spin !== undefined) {
        part.setSpin(update.spin);
      }

      // Simple devices (like LEDs) that only need to change some CSS properties.
      for (let [key, value] of Object.entries(update.cssProperties || {})) {
        if (!part.rootElement)
          throw `part ${part.id} has no root element`;
        part.rootElement.style.setProperty('--' + key, value);
      }

      // Some parts use the Web Animation API to animate some CSS properties.
      if (part.animation) {
        // Cancel an ongoing animation if there is one.
        part.animation.cancel();
        part.animation = null;
      }
      if (update.cssBlink) {
        // Blink some CSS properties: turn them on and off at a given frequency
        // and duty cycle. This is done using an animation (instead of doing it
        // all in JS) to improve performance at high frequencies.
        let startProperties = {};
        for (let [key, value] of Object.entries(update.cssProperties || {})) {
          startProperties['--'+key] = value;
        }
        let endProperties = {};
        for (let [key, value] of Object.entries(update.cssBlink.cssPropertiesOff || {})) {
          endProperties['--'+key] = value;
        }
        part.animation = part.rootElement.animate(
          [
            startProperties,
            Object.assign({offset: update.cssBlink.dutyCycle}, startProperties),
            Object.assign({offset: update.cssBlink.dutyCycle}, endProperties),
            endProperties,
          ],
          {
            duration: update.cssBlink.period,
            iterations: Infinity,
          },
        );
      }

      // Accelerometer sensor reading, which must be done from the UI thread
      // (not a worker thread).
      part.configureAccelerometer(update.accelFrequency);

      // Update the properties panel at the bottom if needed.
      // TODO: use IntersectionObserver to only update these properties when
      // visible! That should reduce CPU usage for fast-changing properties.
      if (update.properties) {
        let prop = this.propertyElements[update.id];
        if (!prop) {
          console.error('properties not defined for ' + update.id);
        } else if (prop.text) {
          // Simple text-based property.
          prop.text.textContent = update.properties;
        } else if (prop.ledstrip) {
          // LED strip in various color combinations.
          for (let i=0; i<prop.ledstrip.length; i++) {
            let ledElements = prop.ledstrip[i];
            let values = update.properties[i];
            for (let j=0; j<ledElements.length; j++) {
              let channel = ledElements[j];
              let value = values[j];
              channel.textContent = value;
              let color = { // use the theme's ANSI colors on VS Code
                'red': 'var(--vscode-terminal-ansiRed, #f00)',
                'green': 'var(--vscode-terminal-ansiGreen, #0f0)',
                'blue': 'var(--vscode-terminal-ansiBlue, #00f)',
              }[prop.colors[j].color];
              channel.style.backgroundImage = 'linear-gradient(to left, '+color+' '+(value/255*75)+'%, transparent 0%)';
            }
          }
        } else {
          console.warn('unknown property:', update.properties);
        }
      }

      // Add the current consumption to the power panel at the bottom.
      if ('power' in update) {
        this.updatePower(update.id, update.power);
      }
    }
  }

  updatePower(id, power) {
    let row = this.powerElements[id];
    if (power.current !== row.current || power.maxCurrent !== row.maxCurrent || power.avgCurrent !== row.avgCurrent) {
      row.current = power.current;
      row.maxCurrent = power.maxCurrent;
      row.avgCurrent = power.avgCurrent;
      while (row) {
        if (row.children.length) {
          row.element.textContent = formatCurrent(sumCurrentChildren(row, 'current'));
          row.elementMax.textContent = formatCurrent(sumCurrentChildren(row, 'maxCurrent'));
          row.elementAvg.textContent = formatCurrent(sumCurrentChildren(row, 'avgCurrent'));
        } else {
          row.element.textContent = formatCurrent(row.current);
          row.elementMax.textContent = formatCurrent(row.maxCurrent);
          row.elementAvg.textContent = formatCurrent(row.avgCurrent);
        }
        row = row.parent;
      }
    }
  }

  // findWire returns the wire between the given two pins, if there is one.
  findWire(from, to) {
    return this.wires.find(wire =>
      wire.from === from && wire.to === to || wire.from === to && wire.to === from);
  }

  // updateConnections updates the current netlist as calculated by the web
  // worker. It is used to show connected pins and wires when hovering over
  // them.
  updateConnections(lists) {
    // Connected pins may be highlighted right now.
    for (let el of this.schematic.querySelectorAll('.hover-connection')) {
      el.classList.remove('hover-connection');
    }
    for (let pinIds of lists) {
      let pins = [];
      for (let pinId of pinIds) {
        let pin = this.getPin(pinId);
        if (pin) {
          pins.push(pin);
          pin.connected = pins;
        }
      }
    }
  }

  // Set the speed of the simulator, which is currently assumed to be 1 (normal
  // speed) or 0 (stopped).
  setSpeed(speed) {
    this.root.querySelector('.schematic-button-pause').disabled = false;
    this.root.classList.toggle('paused', speed === 0);
    this.simulator.sound.setPaused(speed === 0);
    if (this.parts) {
      for (let part of this.parts.values()) {
        part.setSpeed(speed);
      }
    }
  }
}

// highlightConnection adds the .hover-connection to all given pins and
// connected wires.
function highlightConnection(pins) {
  if (!pins) {
    return;
  }
  for (let connectedPin of pins) {
    connectedPin.element.classList.add('hover-connection');
    for (let wire of connectedPin.wires) {
      wire.element.classList.add('hover-connection');
    }
  }
}

// unhighlightConnection undoes highlightConnection.
function unhighlightConnection(pins) {
  if (!pins) {
    return;
  }
  for (let connectedPin of pins) {
    connectedPin.element.classList.remove('hover-connection');
    for (let wire of connectedPin.wires) {
      wire.element.classList.remove('hover-connection');
    }
  }
}

// Terminal at the bottom of the screen.
class Terminal {
  // Maximum number of lines in the terminal. Lines will be removed when going
  // beyond this.
  MAX_LINES = 1000;

  constructor(parent) {
    this.parent = parent;
    this.observer = new IntersectionObserver(this.#intersectionChange.bind(this));
    this.observer.observe(this.parent);
    this.parent.addEventListener('scroll', e => {
      // Update stick-to-bottom property on scroll.
      if (this.isVisible) {
        let distanceFromBottom = this.parent.scrollHeight - this.parent.scrollTop - this.parent.clientHeight;
        this.stuckToBottom = distanceFromBottom < 2;
      }
    });
    this.isVisible = true;
    this.stuckToBottom = true;
    this.lineText = '';
    this.line = null;
    this.lines = [];
  }

  #intersectionChange(entries) {
    let isVisible = entries[0].isIntersecting;
    if (isVisible && !this.isVisible) {
      // Terminal became visible, so scroll to the bottom if needed.
      if (this.stuckToBottom) {
        this.parent.scrollTop = this.parent.scrollHeight;
      }
    }
    this.isVisible = isVisible;
  }

  // Clear any existing content from the terminal (including a possible error
  // message) and insert the given message.
  clear(message) {
    for (let line of this.lines) {
      line.remove();
    }
    this.line = null;
    this.appendMessage(message);
  }

  // Append the given error message to the terminal.
  appendError(message) {
    this.appendMessage(message, 'error');
  }

  // Add a single message to the terminal.
  appendMessage(message, messageClass) {
    if (this.line && this.lineText === '\u200b') {
      // Remove previous empty line.
      this.line.remove();
      this.lines.pop();
    }
    this.line = null; // don't continue with previous line.
    let messageDiv = document.createElement('div');
    messageDiv.classList.add('message');
    messageDiv.classList.add(messageClass ? messageClass : 'info');
    messageDiv.textContent = message;
    this.#pushLine(messageDiv);
  }

  // Write the given message to the terminal, as normal text.
  write(msg) {
    // Write each line to the terminal.
    let parts = msg.split('\n');
    for (let i=0; i<parts.length; i++) {
      if (this.line === null || i !== 0) {
        this.line = document.createElement('div');
        this.line.classList.add('output');
        this.lineText = '\u200b'; // zero-width space, to show empty lines
        this.#pushLine(this.line);
      }
      this.lineText += parts[i];
      this.line.textContent = this.lineText;
    }

    // Scroll down if we're already scrolled down.
    if (this.isVisible) {
      if (this.stuckToBottom) {
        this.parent.scrollTop = this.parent.scrollHeight;
      }
    }
  }

  // Add a single element to the terminal, removing lines when there are too
  // many already in the terminal.
  #pushLine(line) {
    this.parent.appendChild(line);
    this.lines.push(line);
    while (this.lines.length > this.MAX_LINES) {
      this.lines.shift().remove();
    }
  }
}

// Tooltip that's shown when hovering over some things (like a pin).
class Tooltip {
  constructor(element, simulator) {
    this.object = null;     // the object for which this tooltip is shown
    this.element = element; // the tooltip element
    this.simulator = simulator;
    this.onremove = null;        // callback to call when the tooltip is hidden (for whatever reason)
    this.calculateCoords = null; // callback to receive the current tooltip coordinates
  }

  // Create a new tooltip, or replace an existing one.
  //
  //   object: a reference object, used to identify a tooltip for one unique object.
  //   text: the text contents of the tooltip
  //   onremove: callback to call when the tooltip is removed.
  //   calculateCoords: callback to obtain the current tooltip coordinates (returns [x, y]).
  create(object, text, onremove, calculateCoords) {
    // Replace previous tooltip, if it exists.
    if (this.object) {
      this.remove(this.object);
    }

    // Set up a new tooltip.
    this.object = object;
    this.element.textContent = text;
    this.calculateCoords = calculateCoords;
    this.calculatePosition();
    this.updatePosition();
    this.element.classList.add('visible');
    this.onremove = onremove;
  }

  // Remove a tooltip. The 'object' paramter must be the same that was passed to
  // 'create'.
  remove(object) {
    if (object !== this.object) {
      // Not the current object (e.g. a new tooltip may be shown before the old
      // one was removed).
      return;
    }

    // Remove the tooltip.
    this.element.classList.remove('visible');
    if (this.onremove) {
      this.onremove();
      this.onremove = null;
    }
    this.calculateCoords = null;
  }

  // Determine the new location of the tooltip, if there is a visible tooltip.
  // This may force a layout, but won't affect the DOM.
  calculatePosition() {
    if (this.calculateCoords !== null) {
      [this.top, this.left] = this.calculateCoords();
    }
  }

  // Apply previously calculated position (see calculatePosition) to the DOM.
  // This won't force a layout, it only writes to the DOM.
  updatePosition() {
    if (this.calculateCoords !== null) {
      let schematicRect = this.simulator.schematicRect;
      this.element.style.top = (this.top - schematicRect.y - 30) + 'px';
      this.element.style.left = (this.left - schematicRect.x - 11.5) + 'px';
    }
  }
}

// Cached JSON and SVG requests.
var requestCache = {};

// loadJSON returns the JSON at the given location and caches the result for
// later re-use. The response must not be modified.
async function loadJSON(location) {
  if (!(location in requestCache)) {
    requestCache[location] = (async () => {
      let response = await fetch(location);
      if (!response.ok) {
        throw `Could not request JSON at ${location}: HTTP error ${response.status} ${response.statusText}`;
      }
      return await response.json();
    })();
  }
  return await requestCache[location];
}

// loadSVG returns a SVG root object loaded from the given location and caches
// the result for later re-use. The response is cloned before returning, so can
// be modified by the caller.
async function loadSVG(location) {
  if (!(location in requestCache)) {
    requestCache[location] = new Promise((resolve, reject) => {
      // Load the SVG file.
      // Doing this with XHR because XHR allows setting responseType while the
      // newer fetch API doesn't.
      // Reject the request on error so that we can at least show something went
      // wrong in the UI (instead of hanging on "Restarting simulation...").
      let xhr = new XMLHttpRequest();
      xhr.open('GET', location);
      xhr.responseType = 'document';
      xhr.send();
      xhr.onload = () => {
        if (xhr.status !== 200) {
          reject(`unexpected HTTP error ${xhr.status} ${xhr.statusText} for URL ${location}`)
          return;
        }
        if (!xhr.response) {
          // This can happen for example when the response isn't an XML file.
          reject('no response received when fetching SVG');
          return;
        }
        resolve(xhr.response.rootElement);
      };
      xhr.onerror = () => {
        reject(`unknown error (status ${xhr.status}) while fetching ${location}`);
      };
    });
  }
  let svg = await requestCache[location];
  return svg.cloneNode(true);
}

// Create the configuration for a new part from parts.json, using the options
// chosen by the user.
function createPartConfig(part, options) {
  let config = Object.assign({}, part.config, options);
  if (config.ring) {
    config.humanName = `NeoPixel ${config.length} Ring`;
  }
  if (config.grid) {
    config.length = config.rows * config.columns;
    config.humanName = `NeoPixel ${config.rows}x${config.columns} Grid`;
  }
  return config;
}

// Update the SVG of parts that can have a different number of LEDs.
function applyPartSize(svg, config) {
  if (config.ring) {
    resizeRing(svg, config.length);
  } else if (config.grid) {
    resizeGrid(svg, config.rows, config.columns);
  }
}

// Replace all elements that match the selector with copies of the first one.
function repeatElement(svg, selector, count, transform) {
  let elements = svg.querySelectorAll(selector);
  let copies = [];
  for (let i = 0; i < count; i++) {
    let copy = elements[0].cloneNode(true);
    copy.setAttribute('transform', transform(i));
    copies.push(copy);
  }
  elements[0].before(...copies);
  elements.forEach(el => el.remove());
}

// Change the number of LEDs in the SVG of a NeoPixel grid. The LEDs are
// numbered from left to right, starting at the top row.
function resizeGrid(svg, rows, columns) {
  const pitch = 8.9; // distance between LEDs in millimeters
  let width = columns * pitch;
  let height = rows * pitch;
  svg.setAttribute('viewBox', `-2 0 ${width + 4} ${height}`);
  svg.setAttribute('width', (width + 4).toFixed(2) + 'mm');
  svg.setAttribute('height', height.toFixed(2) + 'mm');
  let pcb = svg.querySelector('.grid-pcb');
  pcb.setAttribute('width', width);
  pcb.setAttribute('height', height);

  let position = (i, y) => `translate(${(i % columns + 0.5) * pitch}, ${Math.floor(i / columns) * pitch + y})`;
  repeatElement(svg, '.grid-led', rows * columns, i => position(i, pitch / 2));
  repeatElement(svg, '.grid-capacitor', rows * columns, i => position(i, 7.9));

  svg.querySelector('[data-pin="dout"]').setAttribute('transform', `translate(${width}, ${height - pitch/2 - 2})`);
}

// Dimensions in millimeters of the rings that Adafruit sells. The radius is
// that of the circle of LEDs. Source (Downloads section):
// https://learn.adafruit.com/adafruit-neopixel-uberguide/downloads
const ringDimensions = {
  12: {radius: 15.025, width: 6.75},
  16: {radius: 19.05, width: 6.4},
  24: {radius: 29.45, width: 6.6},
};

// Change the number of LEDs in the SVG of a NeoPixel ring.
function resizeRing(svg, length) {
  // Other sizes use a similar distance between the LEDs.
  let {radius, width} = ringDimensions[length] || {radius: length * 7.7 / (2 * Math.PI), width: 6.6};
  let outer = radius + width/2;
  let size = (outer * 2).toFixed(2);
  let step = 360 / length;

  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.setAttribute('width', size + 'mm');
  svg.setAttribute('height', size + 'mm');
  let pcb = svg.querySelector('.ring-pcb');
  pcb.parentNode.setAttribute('transform', `translate(${size/2}, ${size/2})`);
  pcb.setAttribute('r', radius);
  pcb.setAttribute('stroke-width', width);
  svg.querySelector('.ring-outer-edge').setAttribute('r', outer - 0.12);
  svg.querySelector('.ring-inner-edge').setAttribute('r', radius - width/2 + 0.12);

  repeatElement(svg, '.ring-led', length, i => `rotate(${i * step}) translate(0, ${-radius})`);
  // There are no capacitors near the pins.
  repeatElement(svg, '.ring-capacitor', length - 4, i => `rotate(${(i + 1.5) * step}) translate(0, ${-radius}) rotate(90)`);

  svg.querySelector('[data-pin="dout"]').setAttribute('transform', `rotate(${-0.5 * step}) translate(-2, ${-outer})`);
  svg.querySelector('[data-pin="din"]').setAttribute('transform', `rotate(${-2.5 * step}) translate(-2, ${-outer})`);
}

// One independent part in the schematic. This might be a separate part like a
// LED, or it might be a board that itself also contains parts. Parts on a board
// are represented differently, though.
class Part {
  constructor(id, config, data, parent, schematic) {
    this.id = id;
    this.config = config;
    this.data = data;
    this.schematic = schematic;
    this.subparts = {};
    this.pins = {};
    this.parent = parent;
    this.tooltipPin = null;
    this.releaseCallbacks = [];
    this.speed = 1;
    this.spin = 0;
    this.spinAnimation = null;

    // Update data if needed.
    data.rotation = data.rotation || 0;
    this.hasTilt = !!config.parts?.some(part => part.type === 'lis3dh');
    this.controls = partControls[this.hasTilt ? 'lis3dh' : config.type] || [];
    if (this.controls.length) {
      let values = {};
      for (let control of this.controls) {
        let value = data.values?.[control.key];
        values[control.key] = Number.isFinite(value) ? Math.min(Math.max(value, control.min), control.max) : control.default;
      }
      data.values = values;
    }
  }

  // Current values of the controls.
  get values() {
    return this.data.values;
  }

  // Change what this sensor measures.
  setValue(key, value) {
    this.data.values = {...this.data.values, [key]: value};
    this.#showValues();
    this.schematic.simulator.schematicEditor.controlPanel.update();
    if (this.hasTilt) {
      this.#sendTilt();
    } else {
      this.sendInput({values: this.values});
    }
  }

  // Tell the accelerometers on this board how far the board is tilted.
  #sendTilt() {
    let x = Math.sin(this.values.tiltX / 180 * Math.PI);
    let y = Math.sin(this.values.tiltY / 180 * Math.PI);
    let z = Math.sqrt(Math.max(1 - x*x - y*y, 0));
    for (let part of Object.values(this.subparts)) {
      if (part.config.type === 'lis3dh') {
        part.sendInput({accel: [-x, y, z]});
      }
    }
  }

  // Send an input event to the simulated part.
  sendInput(event) {
    this.schematic.simulator.postMessage({
      type: 'input',
      id: this.id,
      event: event,
    });
  }

  // Show the values in the SVG, as variables between 0 and 1.
  #showValues() {
    for (let control of this.controls) {
      this.rootElement?.style.setProperty('--control-' + control.key, valueToFraction(control, this.values[control.key]));
    }
  }

  // Load the given part and return it (because constructor() can't be async).
  static async load(data, schematic) {
    let config = {};
    let configBaseURL = schematic.simulator.baseURL;
    if (data.location) {
      // Config object is stored in an external JSON file. Need to load that
      // first.
      let location = new URL(data.location, schematic.simulator.baseURL);
      config = await loadJSON(location);
      configBaseURL = location;
    } else if (data.config) {
      // Config is stored directly in the (modifiable) data object.
      // For example, this may be a simple part created in the Add tab.
      config = data.config;
    }
    let part = new Part(data.id, config, data, null, schematic);
    if (part.config.svg) {
      await part.#loadSVG(configBaseURL);
    }
    return part;
  }

  // loadSVG loads the 'svg' property (this.svg) of this object.
  async #loadSVG(baseURL) {
    // We load these SVGs directly into the DOM, so if they contain scripts that
    // can lead to XSS attacks. So check whether it's one of our SVGs.
    // TODO: instead checking the URL, we should either sanitize the SVGs or use
    // them inside an iframe sandbox. This would allow for custom SVGs.
    if (!RegExp('^(parts/)?[a-z0-9-]+\\.svg$').test(this.config.svg)) {
      throw 'unexpected SVG URL: ' + this.config.svg;
    }

    // Determine the SVG URL, which is relative to the board config JSON file
    // (if there is any).
    let svgUrl = new URL(this.config.svg, baseURL);

    let svg = await loadSVG(svgUrl);
    applyPartSize(svg, this.config);
    this.setRootElement(svg);
    this.width = this.rootElement.getAttribute('width');
    this.height = this.rootElement.getAttribute('height');
  }

  createSubParts() {
    this.subparts = {};
    for (let subconfig of this.config.parts || []) {
      let id = this.id + '.' + subconfig.id;
      let subpart = new Part(id, subconfig, {}, this, this.schematic);
      this.subparts[id] = subpart;
    }

    // Add a single dummy object purely for base current consumption.
    if (!this.config.type && 'baseCurrent' in this.config) {
      let id = this.id + '.basecurrent';
      let subpart = new Part(id, {
        type: 'dummy',
        humanName: 'Other',
        current: this.config.baseCurrent,
      }, {}, this, this.schematic);
      this.subparts[id] = subpart;
    }
  }

  // Create the container for the part SVG and initialize it.
  createElement(schematic) {
    this.container = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    this.container.setAttribute('class', 'board-container');

    // Add background rectangle.
    this.background = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    this.background.classList.add('background');
    this.container.appendChild(this.background);

    // Add SVG to the schematic at the correct location.
    this.svgWrapper = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    this.svgWrapper.appendChild(this.rootElement);
    this.svgWrapper.setAttribute('class', 'board-wrapper');
    this.#showValues();
    this.container.appendChild(this.svgWrapper);
    this.updatePosition();

    // Add some default styles.
    if (this.config.type === 'led' && this.config.color) {
      let [r, g, b] = this.config.color;
      this.rootElement.style.setProperty('--plastic', 'rgba(' + r/2 + ', ' + g/2 + ', ' + b/2 + ', 0.8)');
    }

    svgObjects.set(this.container, this);
    this.container.ondragstart = e => false;

    // Detect parts inside the SVG file. They have a tag like
    // data-part="led".
    for (let el of this.rootElement.querySelectorAll('[data-part]')) {
      let id = this.id+'.'+el.dataset.part;
      let part = this.subparts[id];
      if (!part) {
        console.warn('part not found:', id);
        continue;
      }
      part.setRootElement(el);
    }

    // Detect pins inside the SVG file. They have an attribute like
    // data-pin="D5".
    for (let el of this.rootElement.querySelectorAll('[data-pin]')) {
      if (el.dataset.pin.includes('.')) {
        console.warn('pin name contains dot:', el.dataset.pin);
        continue;
      }
      // Add dot in the middle (only visible on hover).
      let area = el.querySelector('.area');
      let dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      dot.classList.add('pin-hover-dot');
      dot.style.cx = 'calc(' + area.getAttribute('width') + 'px / 2)';
      dot.style.cy = 'calc(' + area.getAttribute('height') + 'px / 2)';
      el.appendChild(dot);

      // Create pin, to attach wires to.
      let pin = new Pin(this, el.dataset.pin, el, dot);
      this.pins[pin.name] = pin;

      svgObjects.set(el, pin);
      el.addEventListener('mouseenter', () => pin.showTooltip());
      el.addEventListener('mouseleave', () => pin.hideTooltip());
    }

    // Detect click areas within the SVG file.
    // This is used for buttons and similar inputs.
    for (let el of this.rootElement.querySelectorAll('[data-clickarea]')) {
      let id = el.dataset.part ? this.id+'.'+el.dataset.part : this.id;
      let wasPressed = false;
      let setPressed = (pressed) => {
        if (pressed !== wasPressed) {
          if (this.schematic.simulator.root.classList.contains('adding-part')) {
            // Don't fire input events before the part has been fully added.
            return;
          }
          wasPressed = pressed;
          this.schematic.simulator.postMessage({
            type: 'input',
            id: id,
            event: pressed ? 'press' : 'release',
          });
        }
      };
      this.releaseCallbacks.push(() => setPressed(false));
      el.addEventListener('pointerdown', e => {
        if (e.button === 0) {
          setPressed(true);
        }
      });
      el.addEventListener('pointerup', e => {
        setPressed(false);
      });
      el.addEventListener('pointercancel', e => {
        setPressed(false);
      });
      el.addEventListener('pointerenter', e => {
        el.style.setProperty('--hover', '1');
      })
      el.addEventListener('pointerleave', e => {
        el.style.setProperty('--hover', '0');
        // This can sometimes happen when pressing and dragging. Without the
        // pointerleave event, the button would remain in the 'pressed' state.
        setPressed(false);
      });
    }

    return this.container;
  }

  // Release the buttons that are being pressed on this part.
  releaseButtons() {
    this.releaseCallbacks.forEach(release => release());
  }

  setRootElement(el) {
    this.rootElement = el;
    this.leds = el.querySelectorAll('[data-type="rgbled"]');
    let canvas = el.querySelector('[data-type="canvas"]');
    if (canvas) {
      this.context = canvas.getContext('2d');
    }
  }

  // workerConfig returns a config object for this part to be sent to the web
  // worker.
  workerConfig() {
    if (!this.config.type) {
      // Add part as a board part. Boards aren't active, they only provide pins
      // to attach to.
      let subconfig = {
        type: 'board',
        id: this.id,
        humanName: this.config.humanName,
        pins: [],
      };
      for (let name in this.pins) {
        subconfig.pins.push(name);
      }
      return subconfig;
    }

    // Regular part (probably sitting on a board).
    return Object.assign({}, this.config, {id: this.id, values: this.values});
  }

  // Return workerConfigu but not just for this part but also for all sub-parts.
  // Return both the parts and the wires as an array.
  workerConfigRecursive() {
    let parts = [];
    let wires = [];

    // Add config for ourself.
    parts.push(this.workerConfig());
    for (let wire of this.config.wires || []) {
      wires.push({
        from: this.id + '.' + wire.from,
        to: this.id + '.' + wire.to,
      });
    }

    // Add config for all subparts, recursively.
    for (let subpart of Object.values(this.subparts)) {
      let [subparts, subwires] = subpart.workerConfigRecursive();
      parts.push(...subparts);
      wires.push(...subwires);
    }

    return [parts, wires];
  }

  // Return the size in millimeters of the box around this part, including
  // rotation.
  boundingSize() {
    let width = parseUnitMM(this.width);
    let height = parseUnitMM(this.height);
    let r = this.data.rotation / 180 * Math.PI;
    let cos = Math.abs(Math.cos(r));
    let sin = Math.abs(Math.sin(r));
    return {
      width: width * cos + height * sin,
      height: width * sin + height * cos,
    };
  }

  // Set a new (x, y) position in millimeters, relative to the center.
  setPosition(x, y) {
    this.data.x = x;
    this.data.y = y;
    this.updatePosition();
    this.schematic.updateWires([this]);
  }

  // Update position according to this.data.x and this.data.y.
  updatePosition() {
    // Set part position relative to the center of the schematic.
    // Do this using calc() so that it stays at the correct position when
    // resizing the window.
    let scale = this.schematic.scale;
    let translateX = this.schematic.translateX;
    let translateY = this.schematic.translateY;
    let r = this.data.rotation / 180 * Math.PI;
    let x = `calc(${this.data.x*scale}mm + ${this.width} * ${-Math.cos(r)/2*scale} + ${this.height} * ${Math.sin(r)/2*scale})`;
    let y = `calc(${this.data.y*scale}mm + ${this.width} * ${-Math.sin(r)/2*scale} + ${this.height} * ${(-Math.cos(r))/2*scale})`;
    this.container.style.transform = `translate(${translateX}mm, ${translateY}mm) translate(${x}, ${y}) rotate(${this.data.rotation}deg)`;
    this.svgWrapper.style.transform = `scale(${scale})`;
    this.background.style.width = `calc(${this.width} * ${scale})`;
    this.background.style.height = `calc(${this.height} * ${scale})`;
  }

  setSelected(selected) {
    this.container.classList.toggle('selected', selected);
  }

  // Remove the part, both in the UI and in the saved state. The wires must
  // already be removed. The parts and wires that should be removed from the
  // running circuit are added to the message.
  remove(message = {parts: [], wires: []}) {
    // If this is a part that's currently being added, cancel that.
    if (this === newPart) {
      newPart = null;
      this.schematic.simulator.root.classList.remove('adding-part');
    }

    this.#removeRecursive(message);
  }

  // Remove this part and all sub-parts, recursively. Add the to-be-removed
  // parts and wires to the message.
  #removeRecursive(message) {
    // Remove the main part.
    this.schematic.parts.delete(this.id);

    // Remove part from the state (if it exists: subparts don't appear in
    // state.parts).
    for (let i in this.schematic.state.parts) {
      let part = this.schematic.state.parts[i];
      if (part.id === this.id) {
        this.schematic.state.parts.splice(i, 1);
        break;
      }
    }

    message.parts.push(this.id);
    this.schematic.simulator.sound.remove(this.id);
    if (this.container) {
      this.container.remove();
    }
    for (let wire of this.config.wires || []) {
      message.wires.push({
        from: this.id + '.' + wire.from,
        to: this.id + '.' + wire.to,
      });
    }

    // Remove the sub-parts.
    for (let subpart of Object.values(this.subparts)) {
      subpart.#removeRecursive(message);
    }

    // Remove a pin tooltip, if it is present.
    if (this.tooltipPin) {
      this.schematic.simulator.tooltip.remove(this.tooltipPin);
    }
  }

  // Set the speed of this one part.
  setSpeed(speed) {
    this.speed = speed;
    if (this.animation) {
      this.animation.updatePlaybackRate(speed);
    }
    this.setSpin(this.spin);
  }

  // Rotate the moving element of a motor, in rotations per second.
  setSpin(spin) {
    this.spin = spin;
    if (!this.spinAnimation) {
      let element = spin && this.rootElement?.querySelector('[data-spin]');
      if (!element) {
        return;
      }
      this.spinAnimation = element.animate(
        [{transform: 'rotate(0deg)'}, {transform: 'rotate(360deg)'}],
        {duration: 1000, iterations: Infinity});
      // Start in the middle, so that it can also turn backwards.
      this.spinAnimation.currentTime = 1e9;
    }
    this.spinAnimation.playbackRate = spin * this.speed;
  }

  // Configure the accelerometer for the given frequency, or disable the
  // accelerometer if the frequency is zero.
  // The values that are read are send back to the web worker so accelerometer
  // sensors can make user of them.
  configureAccelerometer(frequency) {
    if (this.accel) {
      this.accel.stop();
      this.accel = null;
    }
    if (!frequency) {
      return;
    }

    // The sliders are used on devices without an accelerometer.
    if (this.parent?.hasTilt) {
      this.parent.#sendTilt();
    }

    if (window.Accelerometer) {
      // This is the newer API, that is (as of 2025) only supported by
      // Chromium-based browsers.
      // Note: this requires the 'accelerometer' permission. However, this
      // permission seems to be granted by default in Chrome.
      this.accel = new Accelerometer({
        frequency: frequency,
        referenceFrame: 'screen', // relative to what's displayed on screen (import for rotation)
      });
      this.accel.onreading = () => this.#sendAccelData(this.accel.x, this.accel.y, this.accel.z);
      this.accel.start();
    } else {
      // This is the older deprecated API. Firefox will log a warning that it is
      // deprecated, but doesn't provide a replacement 🤷‍♀️ All modern browsers
      // support it though.
      // Safari seems to require asking for permission, which is good, but I
      // have no iPhone to test this on.
      // https://stackoverflow.com/questions/59886073/how-to-check-motion-orientation-permissionstate-in-ios-12-2-by-javascript
      // This API unfortunately doesn't provide a way to tell the update
      // frequency. In Firefox it seems to be 10Hz.
      let listener = (e) => this.#sendAccelData(
        e.accelerationIncludingGravity.x,
        e.accelerationIncludingGravity.y,
        e.accelerationIncludingGravity.z);
      window.addEventListener('devicemotion', listener);

      // Stub an Accelerometer object, so it can be stopped easily.
      this.accel = {
        stop: () => window.removeEventListener('devicemotion', listener),
      };
    }
  }

  #sendAccelData(x, y, z) {
    // The Sensor API uses m/s², but hardware sensors typically use g.
    // The value here comes from Wikipedia:
    // https://en.wikipedia.org/wiki/Standard_gravity
    const g = 9.806;

    // Determine rotation of the sensor.
    let rotation = 0;
    for (let part = this; part; part = part.parent) {
      rotation = (rotation + part.data.rotation) % 360;
    }

    // Apply this rotation.
    let rad = (360 - rotation) / 180 * Math.PI;
    [x, y] = [
      x * Math.cos(rad) + y * Math.sin(rad),
      y * Math.cos(rad) - x * Math.sin(rad),
    ];

    // Send this rotation value to the web worker to update the simulated sensor
    // state.
    this.schematic.simulator.postMessage({
      type: 'input',
      id: this.id,
      event: { accel: [x/g, y/g, z/g]},
    });
  }
}

// A pin wraps a visible pin in the SVG, such as a header pin or a copper area
// on a board. Wires can be attached to such a pin.
class Pin {
  constructor(part, name, element, dot) {
    this.part = part; // Part object
    this.name = name; // pin name (string)
    this.title = element.dataset.title || name;
    this.element = element; // the containing element for this pin (with data-pin="...")
    this.dot = dot; // SVG object to use as center point
    this.wires = new Set();
  }

  get id() {
    return this.part.id + '.' + this.name;
  }

  // Whether this is a 'power' or 'ground' pin, or undefined for all others.
  get kind() {
    for (let wire of this.part.config.wires || []) {
      if (wire.to === this.name && wire.from === 'gnd') {
        return 'ground';
      } else if (wire.to === this.name && wire.from === 'vcc') {
        return 'power';
      }
    }
    if (/^(gnd|vss)/i.test(this.name)) {
      return 'ground';
    } else if (/^(vcc|vdd|vin|vbus|vsys|3v|5v|3\.3v)/i.test(this.name)) {
      return 'power';
    }
  }

  // Get the center coordinates of this pin.
  getCoords() {
    let dotRect = this.dot.getBoundingClientRect();
    let schematicRect = this.part.schematic.simulator.schematicRect;
    let x = dotRect.x + dotRect.width/2 - schematicRect.x - schematicRect.width/2;
    let y = dotRect.y + dotRect.height/2 - schematicRect.y - schematicRect.height/2;
    return [x, y];
  }

  showTooltip() {
    let tooltip = this.part.schematic.simulator.tooltip;
    if (this.part.tooltipPin === this) {
      return; // already visible
    }
    let onremove = () => {
      this.part.tooltipPin = null;
      unhighlightConnection(this.connected);
    };
    tooltip.create(this, this.title, onremove, () => {
      let dotRect = this.dot.getBoundingClientRect();
      return [dotRect.y, dotRect.x + dotRect.width/2];
    });
    this.part.tooltipPin = this;
    highlightConnection(this.connected);
  }

  hideTooltip() {
    this.part.schematic.simulator.tooltip.remove(this);
  }
}

// A wire is a manually drawn wire between two boards (or even between pins of
// the same board).
class Wire {
  // The data object is the one stored in the project. It has the IDs of the pins
  // and optionally a color and a list of bends (as positions in millimeters).
  // While the wire is being drawn, 'to' is null.
  constructor(schematic, from, to, data) {
    this.schematic = schematic;
    this.data = data;
    this.from = from;
    this.to = to;
    this.cursor = null; // end of the wire while drawing it
    this.target = null; // pin to snap to while drawing it
    this.handles = null;
    from.wires.add(this);
    to?.wires.add(this);

    this.element = createSVG('g', 'wire');
    svgObjects.set(this.element, this);
    this.lines = ['wire-edge', 'wire-body', 'wire-shine'].map(name => createSVG('path', name));
    this.ends = [createSVG('circle', 'wire-end'), createSVG('circle', 'wire-end')];
    this.hitArea = createSVG('path', 'wire-hit');
    this.element.append(...this.lines, ...this.ends, this.hitArea);
    this.#applyColor();

    this.element.addEventListener('mouseenter', () => {
      if (this.to) {
        highlightConnection(this.from.connected);
      }
    });
    this.element.addEventListener('mouseleave', () => {
      if (this.to) {
        unhighlightConnection(this.from.connected);
      }
    });
  }

  // Name of the current color. Wires from older projects don't have a color.
  get colorName() {
    if (Object.hasOwn(wireColors, this.data.color)) {
      return this.data.color;
    }
    let kinds = [this.from.kind, this.to?.kind];
    return kinds.includes('ground') ? 'black' : kinds.includes('power') ? 'red' : 'green';
  }

  setColor(name) {
    this.data.color = name;
    this.#applyColor();
  }

  #applyColor() {
    this.element.style.setProperty('--wire-color', wireColors[this.colorName]);
  }

  // Replace the color and bends.
  setData(data) {
    for (let key of ['color', 'points']) {
      if (data[key] === undefined) {
        delete this.data[key];
      } else {
        this.data[key] = data[key];
      }
    }
    this.#applyColor();
    this.#bendsChanged();
  }

  // Add a bend at the given position, in the nearest part of the wire. Returns
  // the index of this bend.
  addBend([x, y]) {
    let points = this.data.points || [];
    let corners = [
      this.schematic.toMillimeters(...this.from.getCoords()),
      ...points,
      this.schematic.toMillimeters(...this.to.getCoords()),
    ];
    let index = 0;
    let nearest = Infinity;
    for (let i = 0; i < corners.length - 1; i++) {
      let distance = distanceToLine([x, y], corners[i], corners[i+1]);
      if (distance < nearest) {
        nearest = distance;
        index = i;
      }
    }
    this.data.points = points.toSpliced(index, 0, [roundMM(x), roundMM(y)]);
    this.#bendsChanged();
    return index;
  }

  setBend(index, position) {
    this.data.points = this.data.points.with(index, position.map(roundMM));
    this.update();
  }

  removeBend(index) {
    this.data.points = this.data.points.toSpliced(index, 1);
    if (!this.data.points.length) {
      delete this.data.points;
    }
    this.#bendsChanged();
  }

  #bendsChanged() {
    if (this.handles) {
      this.showHandles();
    }
    this.update();
  }

  // Calculate the coordinates of both ends of the wire.
  // This will cause a reflow if needed, but doesn't change the DOM.
  calculate() {
    this.start = this.from.getCoords();
    let to = this.to || this.target;
    this.end = to ? to.getCoords() : this.schematic.toPixels(...this.cursor);
  }

  // Apply the previously calculated coordinates, without causing a reflow.
  apply() {
    let scale = this.schematic.scale * pixelsPerMillimeter;
    let bends = (this.data.points || []).map(([x, y]) => this.schematic.toPixels(x, y));
    let points = [this.start, ...bends, this.end];
    let {path, outline} = wirePath(points, scale);
    for (let line of this.lines) {
      line.setAttribute('d', path);
    }
    // Leave the pins free, so that they can still be clicked.
    this.hitArea.setAttribute('d', 'M ' + trimLine(outline, 1.3 * scale).join(' L '));
    for (let [i, [x, y]] of [this.start, this.end].entries()) {
      this.ends[i].setAttribute('cx', x);
      this.ends[i].setAttribute('cy', y);
    }
    if (this.handles) {
      for (let [i, [x, y]] of points.entries()) {
        this.handles.children[i].setAttribute('cx', x);
        this.handles.children[i].setAttribute('cy', y);
      }
    }
  }

  update() {
    this.calculate();
    this.apply();
  }

  setSelected(selected) {
    this.element.classList.toggle('selected', selected);
    if (!selected && this.handles) {
      this.handles.remove();
      this.handles = null;
    }
  }

  // Show circles to move the ends and the bends.
  showHandles() {
    this.handles?.remove();
    this.handles = createSVG('g', 'wire-handles');
    let count = (this.data.points || []).length + 2;
    for (let i = 0; i < count; i++) {
      let handle = createSVG('circle', 'wire-handle');
      svgObjects.set(handle, this);
      if (i === 0 || i === count - 1) {
        handle.dataset.side = i === 0 ? 'from' : 'to';
      } else {
        handle.dataset.index = i - 1;
      }
      this.handles.append(handle);
    }
    this.schematic.wireGroup.append(this.handles);
    this.update();
  }

  // Remove the wire from the UI and from the pins.
  detach() {
    // This connection might be highlighted right now. Make sure it is properly
    // un-highlighted.
    unhighlightConnection(this.from.connected);
    this.setSelected(false);
    this.from.wires.delete(this);
    this.to?.wires.delete(this);
    this.element.remove();
  }
}

// Return the SVG path for a wire through the given points, and an approximation
// of it as a list of points.
function wirePath(points, scale) {
  let [x1, y1] = points[0];
  if (points.length === 2) {
    // Hang down a bit, like a real cable.
    let [x2, y2] = points[1];
    let sag = Math.min(Math.hypot(x2 - x1, y2 - y1) * 0.2, 8 * scale);
    let cx = (x1 + x2) / 2;
    let cy = (y1 + y2) / 2 + sag;
    let outline = [];
    for (let i = 0; i <= 12; i++) {
      let t = i / 12;
      let a = (1 - t) * (1 - t), b = 2 * t * (1 - t), c = t * t;
      outline.push([a*x1 + b*cx + c*x2, a*y1 + b*cy + c*y2]);
    }
    return {path: `M ${x1},${y1} Q ${cx},${cy} ${x2},${y2}`, outline};
  }

  // Straight lines with rounded corners.
  let path = `M ${x1},${y1}`;
  for (let i = 1; i < points.length - 1; i++) {
    let [x, y] = points[i];
    let [before, after] = [points[i-1], points[i+1]].map(([px, py]) => {
      let length = Math.hypot(px - x, py - y) || 1;
      let distance = Math.min(3 * scale, length / 2);
      return [x + (px - x) / length * distance, y + (py - y) / length * distance];
    });
    path += ` L ${before} Q ${x},${y} ${after}`;
  }
  return {path: path + ` L ${points.at(-1)}`, outline: points};
}

// Remove the given distance from both ends of a line.
function trimLine(points, distance) {
  let trimStart = (points, distance) => {
    for (let i = 0; i < points.length - 1; i++) {
      let [x1, y1] = points[i];
      let [x2, y2] = points[i+1];
      let length = Math.hypot(x2 - x1, y2 - y1);
      if (length > distance) {
        let start = [x1 + (x2 - x1) * distance / length, y1 + (y2 - y1) * distance / length];
        return [start, ...points.slice(i+1)];
      }
      distance -= length;
    }
    return points.slice(-1);
  };
  return trimStart(trimStart(points, distance).reverse(), distance);
}

// Return the distance between a point and a line segment.
function distanceToLine([x, y], [x1, y1], [x2, y2]) {
  let dx = x2 - x1;
  let dy = y2 - y1;
  let t = ((x - x1) * dx + (y - y1) * dy) / (dx*dx + dy*dy || 1);
  t = Math.min(Math.max(t, 0), 1);
  return Math.hypot(x - x1 - t*dx, y - y1 - t*dy);
}

// Part from the older Add tab that follows the mouse until it is placed.
let newPart = null;

document.addEventListener('mousemove', e => {
  if (newPart) {
    newPart.setPosition(...newPart.schematic.schematicPosition(e));
  }
});

// Parse CSS unit, and return the value in millimeters.
function parseUnitMM(value) {
  if (value.endsWith('mm')) {
    return parseFloat(value.slice(0, -2));
  }
  throw `unknown value: ${value}`;
}

// Parse compiler errors from the Go (or TinyGo) compiler and convert them to an
// array of diagnostics ready to give to the editor.
function parseCompilerErrors(message) {
  if (message instanceof Error) {
    // This can happen for example when the WebAssembly binary imports a
    // function that is not defined in the runner.
    return ['JavaScript error while running code:\n' + message.message, []];
  }
  let output = '';
  let diagnostics = [];
  let messageRegExp = new RegExp("^main\.go:([0-9]+)(:([0-9]+))?: (.*)\n$")
  let posRegExp = new RegExp("^main\.go:([0-9]+)(:([0-9]+))?$")
  let lines = message.split('\n');
  for (let line of lines) {
    if (line === '') continue;

    // Parse JSON build output.
    if (!line.startsWith('{')) {
      console.warn('non-JSON compiler error:', line);
      output += line + '\n';
      continue;
    }
    let data;
    try {
      data = JSON.parse(line);
    } catch (e) {
      console.warn('failed to parse JSON compiler error:', line);
      output += line + '\n';
      continue;
    }
    if (data.Action !== 'build-output') {
      continue;
    }

    // Parse error message.
    output += data.Output;
    let result = messageRegExp.exec(data.Output);
    if (result === null) {
      continue;
    }

    // Create the diagnostic to be sent to the editor.
    let diagnostic = {
      line: parseInt(result[1]),
      col: result[3] ? parseInt(result[3]) : 0,
      severity: 'error',
      message: result[4],
    };
    diagnostics.push(diagnostic)

    // Check whether there is an end position, for slightly better (IDE-like)
    // inline error messages.
    let endPosParsed = posRegExp.exec(data.EndPos);
    if (endPosParsed !== null) {
      if (parseInt(endPosParsed[1]) === diagnostic.line) {
        diagnostic.col2 = parseInt(endPosParsed[3]);
      }
    }
  }
  return [output, diagnostics];
}

// Upgrade state object if the configuration is of an older type.
function upgradeOldState(state) {
  // state.parts used to be a map. Unfortunately, maps in JSON don't keep their
  // order so parts would get reordered. So it was switched to an array instead.
  // This upgrades the parts map to a parts array (keeping the main part at the
  // beginning).
  if (!(state.parts instanceof Array)) {
    let parts = [];
    for (let [id, data] of Object.entries(state.parts)) {
      data.id = id;
      if (id === 'main') {
        parts.unshift(data);
      } else {
        parts.push(data);
      }
    }
    state.parts = parts;
  }

  // Rename SVG locations like "led-tht-5mm.svg" to "parts/led-tht-5mm.svg".
  for (let part of state.parts) {
    if (!part.config) continue;
    if (RegExp('^[a-z0-9-]+\\.svg$').test(part.config.svg)) {
      part.config.svg = 'parts/' + part.config.svg;
    }
  }
}

// Return a human readable version of the input current, which is in amperes
// (floating point).
function formatCurrent(current) {
  if (current === 0) {
    return '0';
  } else if (!current) {
    return '?'; // NaN, undefined, etc
  } else if (current < 0.0009995) { // rounds to less than 1mA
    return (current * 1000 * 1000).toPrecision(3) + 'µA';
  } else if (current < 0.9995) {
    return (current * 1000).toPrecision(3) + 'mA';
  } else {
    return current.toFixed(2) + 'A';
  }
}

// Add the current of all the children of this row together, recursively.
function sumCurrentChildren(row, property) {
  let sum = 0;
  for (let child of row.children) {
    sum += child[property] + sumCurrentChildren(child, property);
  }
  return sum;
}
