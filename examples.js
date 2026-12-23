import { boards } from './boards.js';

export { loadExample, setupExamples };

// This file controls the window with examples. The examples are stored in the
// examples directory, see examples/README.md.

const levels = {
  Basic: 'Learn one thing at a time',
  Intermediate: 'Combine sensors, sound, movement and displays',
  Advanced: 'Complete projects and games',
};

let catalog = null;

async function fetchFile(path) {
  let response = await fetch('examples/' + path);
  if (!response.ok) {
    throw new Error(`could not load examples/${path}: ${response.status}`);
  }
  return response;
}

async function loadCatalog() {
  if (!catalog) {
    catalog = await (await fetchFile('examples.json')).json();
  }
  return catalog;
}

// loadExample returns a new project with the code and circuit of this example.
async function loadExample(id) {
  let example = (await loadCatalog()).find(example => example.id === id);
  if (!example) {
    return null;
  }
  let [code, circuit] = await Promise.all([
    fetchFile(id + '/main.go').then(response => response.text()),
    fetchFile(id + '/circuit.json').then(response => response.json()),
  ]);
  return {
    name: 'example-' + id,
    defaultHumanName: example.title,
    code: code,
    compiler: 'tinygo',
    parts: circuit.parts,
    wires: circuit.wires,
  };
}

function createElement(tag, className, text) {
  let element = document.createElement(tag);
  element.className = className;
  if (text !== undefined) {
    element.textContent = text;
  }
  return element;
}

function createCard(example) {
  let card = createElement('button', 'example-card');
  card.type = 'button';
  card.dataset.id = example.id;
  let image = createElement('img', 'example-image');
  image.src = `examples/${example.id}/preview.webp`;
  image.alt = '';
  image.width = 480;
  image.height = 300;
  image.loading = 'lazy';
  let text = createElement('span', 'example-text');
  text.append(
    createElement('span', 'example-title', example.title),
    createElement('span', 'example-description', example.description),
    createElement('span', 'example-board', boards[example.board].humanName),
  );
  card.append(image, text);
  return card;
}

// setupExamples prepares the window. The open function is called to open the
// example, and getProjectName returns the name of the current project.
function setupExamples({open, getProjectName}) {
  let modal = document.querySelector('#examplesModal');
  let search = modal.querySelector('.examples-search');
  let boardSelect = modal.querySelector('.examples-board');
  let list = modal.querySelector('.examples-list');
  let status = modal.querySelector('.examples-status');
  let sections = [];
  let loading = false;

  let filter = () => {
    let words = search.value.toLowerCase().split(/\s+/);
    let count = 0;
    for (let {element, cards} of sections) {
      let visible = 0;
      for (let {card, example, text} of cards) {
        let match = (!boardSelect.value || example.board === boardSelect.value) &&
          words.every(word => text.includes(word));
        card.hidden = !match;
        visible += match;
      }
      element.hidden = !visible;
      count += visible;
    }
    status.textContent = count === 1 ? '1 example' : count ? `${count} examples` : 'No examples found. Try another word or board.';
  };

  let build = (examples) => {
    for (let name in boards) {
      if (examples.some(example => example.board === name)) {
        boardSelect.append(new Option(boards[name].humanName, name));
      }
    }
    for (let [level, description] of Object.entries(levels)) {
      let element = createElement('section', 'examples-section');
      let title = createElement('h2', 'examples-level', level);
      title.append(createElement('small', '', description));
      let grid = createElement('div', 'examples-grid');
      let cards = examples.filter(example => example.level === level).map(example => ({
        card: createCard(example),
        example: example,
        text: [example.title, example.description, boards[example.board].humanName, level].join(' ').toLowerCase(),
      }));
      grid.append(...cards.map(({card}) => card));
      element.append(title, grid);
      sections.push({element, cards});
      list.append(element);
    }
  };

  modal.addEventListener('show.bs.modal', async () => {
    try {
      let examples = await loadCatalog();
      if (!sections.length) {
        build(examples);
      }
    } catch (e) {
      console.error(e);
      status.textContent = 'Could not load the examples. Close this window and try again.';
      return;
    }
    for (let {cards} of sections) {
      for (let {card, example} of cards) {
        card.toggleAttribute('aria-current', getProjectName() === 'example-' + example.id);
      }
    }
    filter();
  });
  modal.addEventListener('shown.bs.modal', () => {
    // Don't open the keyboard on a touch screen.
    if (matchMedia('(hover: hover)').matches) {
      search.focus();
    }
  });
  search.addEventListener('input', filter);
  boardSelect.addEventListener('change', filter);

  list.addEventListener('click', async e => {
    let card = e.target.closest('.example-card');
    if (!card || loading) {
      return;
    }
    loading = true;
    try {
      await open('example-' + card.dataset.id);
      modal.querySelector('.btn-close').click();
    } catch (e) {
      console.error(e);
      status.textContent = 'Could not load this example. Try again.';
    } finally {
      loading = false;
    }
  });
}
