/* global L */
import { api, el, confirmButton } from './ui.js';
import { createMap, pin, playerDot } from './map.js';
import { getBestFix } from './location.js';
import { evaluateFix } from './shared/geo.js';

const app = document.getElementById('app');
const toastBox = document.getElementById('toast');
const tokenKey = (id) => `trailspark:${id}`;
const rehearsalKey = (id) => `trailspark:rehearse:${id}`;

let config;
let game = null; // { huntId, token, view, map, layer, dot, trail, sheet }

const LOCATION_HELP = {
  denied: 'Location permission is blocked. Allow location for this site in your browser settings, then try again.',
  unavailable: 'Your device couldn’t work out where you are. Check that location services are on and try again.',
  timeout: 'No position arrived in time. Step into the open and try again.',
  unsupported: 'This browser doesn’t offer location. Try a current phone browser.',
  insecure: 'Browsers only share location over HTTPS (or on localhost). Ask your organizer for a secure link.',
  stale: 'That position was out of date. Try again.',
  invalid: 'That position couldn’t be read. Try again.',
};

function toast(message) {
  toastBox.textContent = message;
  toastBox.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => toastBox.classList.remove('show'), 4500);
}

function showError(message, retry) {
  leaveGame();
  app.replaceChildren(el('section', { class: 'panel' },
    el('h1', {}, 'Hmm.'), el('p', { role: 'alert' }, message),
    el('button', { class: 'primary', onclick: retry }, 'Try again'),
    el('button', { class: 'link', onclick: showHome }, 'All hunts')));
}

function leaveGame() {
  game?.map.remove();
  game = null;
}

async function showHome() {
  leaveGame();
  if (location.hash) history.replaceState(null, '', location.pathname);
  app.replaceChildren(el('p', { class: 'loading' }, 'Finding hunts…'));
  let hunts;
  try {
    ({ hunts } = await api('hunts'));
  } catch (error) {
    return showError(error.message, showHome);
  }
  app.replaceChildren(el('section', { class: 'panel' },
    el('p', { class: 'eyebrow' }, 'Trailspark'),
    el('h1', {}, 'Pick your trail'),
    hunts.length ? null : el('p', {}, 'No hunts are published yet. An organizer can create one.'),
    hunts.map((hunt) => {
      const saved = localStorage.getItem(tokenKey(hunt.id));
      return el('article', { class: 'card' },
        el('h2', {}, hunt.title),
        el('p', {}, hunt.description),
        el('p', { class: 'muted' }, `${hunt.checkpoints} stops`),
        el('button', { class: 'primary', onclick: () => openHunt(hunt.id) }, saved ? 'Continue' : 'Start hunt'));
    }),
    el('p', { class: 'muted' }, el('a', { href: '/admin' }, 'Organizer screen'))));
}

async function openHunt(huntId) {
  app.replaceChildren(el('p', { class: 'loading' }, 'Loading your trail…'));
  try {
    let token = localStorage.getItem(tokenKey(huntId));
    let view;
    if (token) {
      try {
        ({ view } = await api('play', { token }));
      } catch (error) {
        if (error.status !== 401) throw error;
        token = null; // the saved session was removed on the server
      }
    }
    if (!token) {
      ({ token, view } = await api(`hunts/${encodeURIComponent(huntId)}/join`, { method: 'POST' }));
      localStorage.setItem(tokenKey(huntId), token);
    }
    buildGame(huntId, token, view);
  } catch (error) {
    showError(error.message, () => openHunt(huntId));
  }
}

// The organizer screen starts the session and leaves its token here.
async function openRehearsal(huntId) {
  try {
    const token = localStorage.getItem(rehearsalKey(huntId));
    if (!token) throw new Error('Start the rehearsal from the organizer screen.');
    const { view } = await api('play', { token });
    buildGame(huntId, token, view);
  } catch (error) {
    showError(error.message, () => openRehearsal(huntId));
  }
}

function buildGame(huntId, token, view) {
  leaveGame();
  const mapBox = el('div', { class: 'map', role: 'region', 'aria-label': 'Hunt map' });
  const trail = el('ol', { class: 'trail', 'aria-label': 'Your progress' });
  const sheet = el('section', { class: 'sheet', tabindex: '-1', 'aria-label': 'Current clue' });
  app.replaceChildren(el('div', { class: 'game' },
    el('header', { class: 'hud' },
      el('button', { class: 'round', 'aria-label': 'Back to all hunts', onclick: showHome }, '←'),
      el('div', {}, el('h1', {}, view.title), trail)),
    mapBox, sheet));
  const map = createMap(mapBox, config.map, { hidePlaceLabels: true, onTileError: () => toast('Map tiles aren’t loading. The clues still work.') });
  game = { huntId, token, view, map, layer: L.layerGroup().addTo(map), dot: null, trail, sheet };
  render();
}

function renderTrail() {
  const { view } = game;
  const done = new Set(view.completed.map((c) => c.number));
  game.trail.replaceChildren(...Array.from({ length: view.total }, (_, i) => {
    const number = i + 1;
    const state = done.has(number) ? 'completed' : view.current?.number === number ? 'current' : 'locked';
    return el('li', { class: state, 'aria-label': `Stop ${number}: ${state}` },
      state === 'completed' ? '✓' : state === 'current' ? String(number) : '?');
  }));
}

function renderMarkers() {
  const { view, layer, map } = game;
  layer.clearLayers();
  const points = [];
  for (const stop of view.completed) {
    pin([stop.lat, stop.lng], 'done', '✓', `Completed: ${stop.name}`).addTo(layer);
    points.push([stop.lat, stop.lng]);
  }
  // While the stop's puzzle is unsolved the server sends no location, so there is no pin.
  if (view.current?.lat !== undefined) {
    const at = [view.current.lat, view.current.lng];
    pin(at, 'current', String(view.current.number), `Current stop ${view.current.number}`, { zIndexOffset: 500 }).addTo(layer);
    L.circle(at, { radius: view.current.radius, className: 'zone', interactive: false }).addTo(layer);
    points.push(at);
  }
  // Pad the bottom so the clue card does not cover the next stop.
  const wide = matchMedia('(min-width: 800px)').matches;
  if (points.length) {
    map.fitBounds(points, { maxZoom: 17, paddingTopLeft: [40, 110],
      paddingBottomRight: wide ? [440, 40] : [40, Math.round(innerHeight * 0.5)] });
  }
}

function questionForm(questions, submitLabel, onSubmit) {
  const status = el('p', { class: 'status', role: 'status' });
  const button = el('button', { class: 'primary', type: 'submit' }, submitLabel);
  const inputs = questions.map((q) => el('input', { name: q.id, required: true, autocomplete: 'off', maxlength: '200' }));
  const hints = questions.map(() => el('p', { class: 'hint', role: 'status' }));
  const showHints = (latest = []) => latest.forEach((q) => {
    const i = questions.findIndex((asked) => asked.id === q.id);
    const message = q.hint ? `Hint: ${q.hint}` : '';
    if (i >= 0 && hints[i].textContent !== message) hints[i].textContent = message;
  });
  showHints(questions);
  const form = el('form', {},
    questions.map((q, i) => el('div', {}, el('label', {}, el('span', {}, q.prompt), inputs[i]), hints[i])),
    button, status);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    button.disabled = true;
    status.textContent = 'Checking…';
    try {
      const result = await onSubmit(Object.fromEntries(inputs.map((input) => [input.name, input.value])));
      if (result?.error === 'wrong_answer') {
        for (const input of inputs) input.setAttribute('aria-invalid', String(result.wrong.includes(input.name)));
        status.textContent = 'Not quite. Check the highlighted answer and try again.';
        inputs.find((i) => result.wrong.includes(i.name))?.focus();
        const { start, current } = result.view;
        showHints(current?.puzzle ? [current.puzzle] : current?.onsite?.questions ?? start?.questions);
      }
    } catch (error) {
      status.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
  return form;
}

// Sends a game action. Redraws only when the game moved, so wrong answers stay typed.
async function act(action, body) {
  const current = game;
  let result;
  try {
    result = await api(`play/${action}`, { method: 'POST', token: current.token, body });
  } catch (error) {
    if (error.status === 401 || error.status === 409) showError(error.message, () => (current.view.rehearsal ? openRehearsal : openHunt)(current.huntId));
    throw error;
  }
  if (game !== current) return result;
  const before = `${current.view.stage}:${current.view.current?.id}:${current.view.completed.length}`;
  current.view = result.view;
  const after = `${result.view.stage}:${result.view.current?.id}:${result.view.completed.length}`;
  if (before !== after) {
    render();
    current.sheet.scrollTop = 0;
    current.sheet.focus({ preventScroll: true });
  }
  return result;
}

function locationPanel() {
  const { view } = game;
  const status = el('p', { class: 'status', role: 'status' });
  const check = el('button', { class: 'primary', type: 'button' }, 'I’m here: check my location');

  async function submit(fix) {
    const result = await act('arrive', { checkpointId: view.current.id, fix });
    if (result.ok) return toast('You made it! On-site clues unlocked.');
    if (result.error !== 'location') return undefined;
    const { status: kind, distance, accuracy } = result.fix;
    if (kind === 'outside') status.textContent = `Not there yet: about ${Math.round(distance)} m away (GPS ±${Math.round(accuracy)} m).`;
    else if (kind === 'inaccurate') status.textContent = `Your GPS is only accurate to about ±${Math.round(accuracy)} m. Move into open sky and try again.`;
    else status.textContent = LOCATION_HELP[kind] ?? LOCATION_HELP.invalid;
    return undefined;
  }

  function codeFallback() {
    const input = el('input', { required: true, autocomplete: 'off', autocapitalize: 'characters', maxlength: '20' });
    const note = el('p', { class: 'status', role: 'status' });
    const button = el('button', { class: 'secondary', type: 'submit' }, 'Unlock with code');
    const form = el('form', {}, el('label', {}, el('span', {}, 'Arrival code'), input), button, note);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      button.disabled = true;
      note.textContent = 'Checking…';
      try {
        const result = await act('code', { checkpointId: view.current.id, code: input.value });
        if (result.ok) toast('Code accepted. On-site clues unlocked.');
        else if (result.error === 'wrong_code') note.textContent = 'That code doesn’t match this stop.';
        else note.textContent = 'This stop no longer takes a code. Reload the page.';
      } catch (error) {
        note.textContent = error.message;
      } finally {
        button.disabled = false;
      }
    });
    return el('details', {}, el('summary', {}, 'GPS not working? Use an arrival code'),
      el('p', { class: 'muted' }, 'Ask your organizer for the code for this stop.'), form);
  }

  async function run(getFix) {
    const current = game;
    check.disabled = true;
    check.classList.add('busy');
    status.textContent = 'Finding you…';
    try {
      const found = await getFix();
      if (game !== current) return;
      if (!found.ok) {
        status.textContent = LOCATION_HELP[found.reason];
      } else {
        current.dot?.remove();
        current.dot = playerDot(found.fix).addTo(current.map);
        // A local hint only; the server makes the decision.
        if (evaluateFix(found.fix, view.current, view.current.radius).status === 'outside') {
          current.map.fitBounds([[found.fix.lat, found.fix.lng], [view.current.lat, view.current.lng]],
            { maxZoom: 17, paddingTopLeft: [40, 110], paddingBottomRight: [40, Math.round(innerHeight * 0.5)] });
        }
        await submit(found.fix);
      }
    } catch (error) {
      status.textContent = error.message;
    } finally {
      check.disabled = false;
      check.classList.remove('busy');
      if (fallback && status.textContent) fallback.open = true;
      if (check.isConnected) check.textContent = 'Check my location again';
    }
  }

  check.addEventListener('click', () => run(() => getBestFix()));
  const fallback = view.current.hasCode ? codeFallback() : null;
  const pretend = view.rehearsal && el('button', { class: 'secondary', type: 'button', onclick: () =>
    act('arrive', { checkpointId: view.current.id, pretend: true })
      .then(() => toast('Pretend arrival. On-site clues unlocked.'))
      .catch((e) => toast(e.message)) }, 'Rehearsal: pretend I’m there');
  return el('div', {}, check, status, fallback, pretend,
    config.allowSimulated && el('button', { class: 'link', type: 'button',
      onclick: () => run(async () => ({ ok: true, fix: { lat: view.current.lat, lng: view.current.lng, accuracy: 5, ageMs: 0 } })) },
    'Developer mode: simulate arrival'),
    el('details', {}, el('summary', {}, 'How location checks work'),
      el('p', {}, 'Your browser reports your position and the game compares it with the stop. It is sent only when you press the button. Browser GPS can be wrong or faked, so this is part of the game, not proof that anyone was there.')));
}

const clueList = (clues) => clues.map((clue) => el('p', { class: 'clue' }, clue));

function render() {
  const { view, sheet } = game;
  renderTrail();
  renderMarkers();
  let content;
  if (view.stage === 'start') {
    content = [el('p', { class: 'eyebrow' }, 'Before you set out'), el('h2', {}, 'Your first clues'),
      clueList(view.start.clues),
      questionForm(view.start.questions, 'Reveal my first stop', async (answers) => {
        const result = await act('start', { answers });
        if (result.ok) toast('Solved! Your first stop is on the map.');
        return result;
      })];
  } else if (view.stage === 'clue') {
    const { current } = view;
    content = [el('p', { class: 'eyebrow' }, `Stop ${current.number} of ${view.total}`),
      el('h2', {}, 'Work out where to go'),
      el('p', { class: 'clue' }, current.travelClue),
      el('p', { class: 'muted' }, 'A right answer puts the stop on your map.'),
      questionForm([current.puzzle], 'Reveal the location', async (answers) => {
        const result = await act('riddle', { checkpointId: current.id, answers });
        if (result.ok) toast('Solved! The stop is on your map.');
        return result;
      })];
  } else if (view.stage === 'travel') {
    const { current } = view;
    content = [el('p', { class: 'eyebrow' }, `Stop ${current.number} of ${view.total}`),
      el('h2', {}, current.teaser || 'Your next stop'),
      el('p', { class: 'clue' }, current.travelClue),
      view.completed.length === 0 && view.start.clues.length
        ? el('details', {}, el('summary', {}, 'Starting clues'), clueList(view.start.clues)) : null,
      locationPanel()];
  } else if (view.stage === 'onsite') {
    const { current } = view;
    content = [el('p', { class: 'eyebrow' }, `You’re at stop ${current.number} of ${view.total}`),
      el('h2', {}, current.teaser || 'On-site clues'),
      clueList(current.onsite.clues),
      questionForm(current.onsite.questions, 'Check answers', async (answers) => {
        const result = await act('answer', { checkpointId: current.id, answers });
        if (result.ok && result.view.stage !== 'complete') toast('Correct! The next stop is revealed.');
        return result;
      })];
  } else {
    content = [el('p', { class: 'eyebrow' }, 'Hunt complete'), el('div', { class: 'trophy', 'aria-hidden': 'true' }, '★'),
      el('h2', {}, `All ${view.total} stops solved!`),
      el('p', {}, view.finishMessage),
      el('ol', {}, view.completed.map((c) => el('li', {}, c.name))),
      confirmButton('Play again', 'Tap again to erase progress', () => act('reset').catch((e) => toast(e.message)), { class: 'secondary' })];
  }
  if (view.rehearsal) {
    content.unshift(el('p', { class: 'muted' }, 'Rehearsal: this is your saved hunt, and players don’t see this game. ',
      el('a', { href: '/admin' }, 'Back to organizer')));
  }
  sheet.replaceChildren(...content.flat().filter(Boolean));
}

async function boot() {
  try {
    config = await api('config');
    const rehearsal = location.hash.match(/^#rehearse=([\w-]+)$/)?.[1];
    await (rehearsal ? openRehearsal(rehearsal) : showHome());
  } catch (error) {
    showError(error.message, boot);
  }
}
boot();
