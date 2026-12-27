/* global L */
import { api, el, confirmButton } from './ui.js';
import { createMap, pin } from './map.js';
import { parseCoordinates } from './shared/coords.js';
import { validCoord } from './shared/geo.js';
import { generateCode } from './shared/codes.js';
import { TEMPLATES } from './shared/templates.js';

const app = document.getElementById('app');
const toastBox = document.getElementById('toast');
const KEY = 'trailspark:organizer-key';

let config;
let editor = null; // { id, status, hunt, map, layer, open, dirty }

function toast(message) {
  toastBox.textContent = message;
  toastBox.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => toastBox.classList.remove('show'), 4000);
}

const call = (path, options = {}) => api(`admin/${path}`, { ...options, token: sessionStorage.getItem(KEY) });

function fail(error) {
  if (error.status === 401) return showLogin(error.message);
  toast(error.message);
  return undefined;
}

function closeEditor() {
  editor?.map.remove();
  editor = null;
}

function showLogin(message) {
  closeEditor();
  sessionStorage.removeItem(KEY);
  const input = el('input', { type: 'password', required: true, autocomplete: 'current-password' });
  const form = el('form', { class: 'panel' },
    el('p', { class: 'eyebrow' }, 'Trailspark'), el('h1', {}, 'Organizer sign in'),
    el('label', {}, el('span', {}, 'Organizer key'), input),
    el('p', { class: 'muted' }, 'Set ADMIN_KEY, or read the generated key in data/admin-key.'),
    el('button', { class: 'primary' }, 'Sign in'),
    el('p', { class: 'status', role: 'alert' }, message ?? ''));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    sessionStorage.setItem(KEY, input.value.trim());
    showList();
  });
  app.replaceChildren(form);
}

async function showList() {
  closeEditor();
  let hunts;
  try { ({ hunts } = await call('hunts')); }
  catch (error) { return fail(error); }
  app.replaceChildren(el('section', { class: 'panel' },
    el('p', { class: 'eyebrow' }, 'Organizer'), el('h1', {}, 'Your hunts'),
    el('button', { class: 'primary', onclick: () => openEditor(null) }, 'New hunt'),
    hunts.map((h) => el('article', { class: 'card' },
      el('h2', {}, h.title),
      el('p', { class: 'muted' }, `${h.status === 'published' ? 'Published' : 'Draft'} · ${h.checkpoints} stops`),
      el('div', { class: 'row' },
        el('button', { class: 'secondary', onclick: () => openEditor(h.id) }, 'Edit'),
        confirmButton('Delete', 'Tap again: deletes hunt and player progress', async () => {
          try { await call(`hunts/${h.id}`, { method: 'DELETE' }); showList(); }
          catch (error) { fail(error); }
        }, { class: 'danger' })))),
    el('p', {}, el('a', { href: '/' }, 'Open the player view'))));
  return undefined;
}

const blankCheckpoint = (lat, lng, name = '') => ({
  id: crypto.randomUUID().slice(0, 8), name, teaser: '', travelClue: '', lat, lng, radius: 50, clues: [], arrivalCode: '', puzzle: null,
  questions: [{ id: crypto.randomUUID().slice(0, 8), prompt: '', answers: [] }],
});
const newHunt = () => ({ title: '', description: '', finishMessage: 'You found them all!', start: { clues: [], questions: [] }, checkpoints: [] });

function markDirty() {
  editor.revision += 1;
  editor.dirty = true;
  editor.saveState.textContent = 'Unsaved changes';
}

// Binds an input to obj[key]; "lines" fields hold one entry per line.
function field(label, obj, key, { area = false, list = false, onchange, ...props } = {}) {
  const input = el(area || list ? 'textarea' : 'input', { rows: area || list ? '3' : undefined, ...props });
  input.value = list ? obj[key].join('\n') : obj[key] ?? '';
  input.addEventListener('input', () => {
    if (list) obj[key] = input.value.split('\n').map((s) => s.trim()).filter(Boolean);
    else if (props.type === 'number' || props.type === 'range') obj[key] = input.value === '' ? null : Number(input.value);
    else obj[key] = input.value;
    markDirty();
    onchange?.();
  });
  return el('label', {}, el('span', {}, label), input);
}

function questionsEditor(owner, redraw) {
  return el('div', {},
    owner.questions.map((q, i) => el('fieldset', {},
      el('legend', {}, `Question ${i + 1}`),
      field('Prompt', q, 'prompt'),
      field('Accepted answers (one per line)', q, 'answers', { list: true }),
      field('Hint after two wrong answers (optional)', q, 'hint', { maxlength: '300' }),
      el('button', { type: 'button', class: 'link', onclick: () => { owner.questions.splice(i, 1); markDirty(); redraw(); } }, 'Remove question'))),
    el('button', { type: 'button', class: 'secondary', onclick: () => {
      owner.questions.push({ id: crypto.randomUUID().slice(0, 8), prompt: '', answers: [] });
      markDirty(); redraw();
    } }, 'Add question'));
}

function applyTemplate(checkpoint, template) {
  const { teaser, travelClue, clues, questions } = structuredClone(template);
  Object.assign(checkpoint, { teaser, travelClue, clues,
    questions: questions.map((q) => ({ id: crypto.randomUUID().slice(0, 8), ...q })) });
  markDirty();
  renderStops();
}

function templatePicker(checkpoint) {
  const select = el('select', {}, TEMPLATES.map((t) => el('option', { value: t.id }, t.label)));
  const help = el('p', { class: 'muted' }, TEMPLATES[0].description);
  const chosen = () => TEMPLATES.find((t) => t.id === select.value);
  select.addEventListener('change', () => { help.textContent = chosen().description; });
  const hasContent = checkpoint.travelClue || checkpoint.clues.length || checkpoint.questions.some((q) => q.prompt);
  const apply = () => applyTemplate(checkpoint, chosen());
  return el('fieldset', {}, el('legend', {}, 'Start from a template'),
    el('label', {}, el('span', {}, 'Template'), select), help,
    hasContent
      ? confirmButton('Apply template', 'Tap again to replace this stop’s clues', apply, { class: 'secondary' })
      : el('button', { type: 'button', class: 'secondary', onclick: apply }, 'Apply template'),
    el('p', { class: 'muted' }, 'Replace the [CAPITALS] placeholders before publishing.'));
}

function puzzleEditor(checkpoint) {
  // An untouched puzzle is saved as none.
  checkpoint.puzzle ??= { prompt: '', answers: [], hint: '' };
  return el('fieldset', {}, el('legend', {}, 'Location puzzle (optional)'),
    el('p', { class: 'muted' }, 'Players solve this, with the travel clue, before the stop appears on their map. Leave it empty to show the stop straight away.'),
    field('Puzzle question', checkpoint.puzzle, 'prompt'),
    field('Accepted answers (one per line)', checkpoint.puzzle, 'answers', { list: true }),
    field('Hint after two wrong answers (optional)', checkpoint.puzzle, 'hint', { maxlength: '300' }));
}

function codeEditor(checkpoint) {
  return el('fieldset', {}, el('legend', {}, 'If GPS fails'),
    field('Arrival code (optional)', checkpoint, 'arrivalCode', { maxlength: '20', autocomplete: 'off' }),
    el('button', { type: 'button', class: 'secondary', onclick: () => {
      checkpoint.arrivalCode = generateCode();
      markDirty(); renderStops();
    } }, 'Generate code'),
    el('p', { class: 'muted' }, 'Give it to a player who can’t pass the location check, or post it at the stop. Anyone who has it can unlock this stop from anywhere.'));
}

function move(index, by) {
  const stops = editor.hunt.checkpoints;
  [stops[index], stops[index + by]] = [stops[index + by], stops[index]];
  markDirty();
  renderStops();
  renderMarkers();
}

function renderStops() {
  const stops = editor.hunt.checkpoints;
  editor.stops.replaceChildren(...stops.map((c, i) => {
    const title = el('strong', {}, `${i + 1}. ${c.name || 'Unnamed stop'}`);
    const details = el('details', { class: 'card', open: editor.open === c.id },
      el('summary', {}, title),
      el('div', { class: 'row' },
        el('button', { type: 'button', class: 'secondary', disabled: i === 0, 'aria-label': `Move stop ${i + 1} up`, onclick: () => move(i, -1) }, '↑ Up'),
        el('button', { type: 'button', class: 'secondary', disabled: i === stops.length - 1, 'aria-label': `Move stop ${i + 1} down`, onclick: () => move(i, 1) }, '↓ Down'),
        confirmButton('Remove', 'Tap again to remove', () => { stops.splice(i, 1); markDirty(); renderStops(); renderMarkers(); }, { class: 'danger' })),
      field('Name (players see it after solving)', c, 'name', { onchange: () => { title.textContent = `${i + 1}. ${c.name || 'Unnamed stop'}`; } }),
      templatePicker(c),
      field('Teaser headline (shown when revealed)', c, 'teaser'),
      field('Travel clue', c, 'travelClue', { area: true }),
      puzzleEditor(c),
      el('div', { class: 'row' },
        field('Latitude', c, 'lat', { type: 'number', step: 'any', onchange: renderMarkers }),
        field('Longitude', c, 'lng', { type: 'number', step: 'any', onchange: renderMarkers })),
      field('Unlock radius in metres (15–500)', c, 'radius', { type: 'number', min: '15', max: '500', onchange: renderMarkers }),
      field('On-site clues (one per line)', c, 'clues', { list: true }),
      questionsEditor(c, renderStops),
      codeEditor(c));
    details.addEventListener('toggle', () => {
      if (details.open) { editor.open = c.id; if (validCoord(c.lat, c.lng)) editor.map.panTo([c.lat, c.lng]); }
    });
    return details;
  }));
  if (!stops.length) editor.stops.append(el('p', { class: 'muted' }, 'No stops yet. Click the map or add coordinates above.'));
}

function renderMarkers() {
  editor.layer.clearLayers();
  const points = [];
  editor.hunt.checkpoints.forEach((c, i) => {
    if (!validCoord(c.lat, c.lng)) return;
    const at = [c.lat, c.lng];
    points.push(at);
    L.circle(at, { radius: c.radius || 50, className: 'zone', interactive: false }).addTo(editor.layer);
    const marker = pin(at, 'current', String(i + 1), c.name || `Stop ${i + 1}`, { draggable: true }).addTo(editor.layer);
    marker.on('dragend', () => {
      const p = marker.getLatLng().wrap();
      c.lat = Number(p.lat.toFixed(6));
      c.lng = Number(p.lng.toFixed(6));
      markDirty(); renderStops(); renderMarkers();
    });
  });
  if (points.length > 1) L.polyline(points, { className: 'route', interactive: false }).addTo(editor.layer);
}

function fitAll() {
  const points = editor.hunt.checkpoints.filter((c) => validCoord(c.lat, c.lng)).map((c) => [c.lat, c.lng]);
  if (points.length) editor.map.fitBounds(points, { padding: [60, 60], maxZoom: 18 });
}

function addStops(points) {
  for (const p of points) editor.hunt.checkpoints.push(blankCheckpoint(p.lat, p.lng, p.name));
  editor.open = editor.hunt.checkpoints.at(-1)?.id;
  markDirty(); renderStops(); renderMarkers();
}

function importPanel() {
  const box = el('textarea', { rows: '4', placeholder: '37.33215, -121.88958, Plaza' });
  const file = el('input', { type: 'file', accept: '.csv,.txt,.json,.geojson' });
  const status = el('p', { class: 'status', role: 'status' });
  file.addEventListener('change', async () => {
    const chosen = file.files[0];
    if (!chosen) return;
    if (chosen.size > 100_000) status.textContent = 'That file is too large (100 KB maximum).';
    else box.value = await chosen.text();
  });
  return el('fieldset', {}, el('legend', {}, 'Add locations'),
    el('label', {}, el('span', {}, 'Paste “lat, lng, name” lines or GeoJSON points'), box),
    el('label', {}, el('span', {}, 'Or upload CSV or GeoJSON'), file),
    el('button', { type: 'button', class: 'secondary', onclick: () => {
      const { points, errors } = parseCoordinates(box.value);
      status.textContent = [`Added ${points.length}.`, ...errors].join(' ');
      if (points.length) { addStops(points); fitAll(); if (!errors.length) box.value = ''; }
    } }, 'Add to map'),
    status,
    el('p', { class: 'muted' }, 'You can also click the map, and drag markers to adjust them.'));
}

async function save() {
  const { id, hunt, revision } = editor;
  const saved = await call(id ? `hunts/${id}` : 'hunts', { method: id ? 'PUT' : 'POST', body: hunt });
  editor.id = saved.id;
  editor.status = saved.status;
  // Anything typed while the request was in flight stays on screen, still unsaved.
  if (editor.revision !== revision) return renderActions();
  editor.hunt = saved.hunt;
  editor.dirty = false;
  editor.saveState.textContent = 'Saved';
  renderDetails(); renderStops(); renderMarkers(); renderActions();
}

async function runAction(action) {
  if (editor.busy) return;
  editor.busy = true;
  editor.problems.replaceChildren();
  try {
    await action();
  } catch (error) {
    editor?.problems.replaceChildren(el('p', {}, error.message),
      el('ul', {}, (error.data?.problems ?? []).map((p) => el('li', {}, p))));
    fail(error);
  } finally {
    if (editor) editor.busy = false;
  }
}

function renderActions() {
  const published = editor.status === 'published';
  editor.actions.replaceChildren(
    el('button', { type: 'button', class: 'primary', onclick: () => runAction(async () => { await save(); toast('Saved.'); }) },
      published ? 'Save changes' : 'Save draft'),
    el('button', { type: 'button', class: 'secondary', onclick: () => runAction(async () => {
      if (!published) await save();
      const record = await call(`hunts/${editor.id}/${published ? 'unpublish' : 'publish'}`, { method: 'POST' });
      editor.status = record.status;
      renderActions();
      toast(published ? 'Unpublished. Players are paused.' : 'Published. Players can start.');
    }) }, published ? 'Unpublish' : 'Publish'),
    el('button', { type: 'button', class: 'secondary', onclick: () => runAction(async () => {
      await save();
      const { token } = await call(`hunts/${editor.id}/rehearse`, { method: 'POST' });
      localStorage.setItem(`trailspark:rehearse:${editor.id}`, token);
      location.assign(`./#rehearse=${editor.id}`);
    }) }, 'Save and rehearse'));
}

function renderDetails() {
  const { hunt } = editor;
  editor.details.replaceChildren(
    field('Hunt title', hunt, 'title'),
    field('Description', hunt, 'description', { area: true }),
    el('fieldset', {}, el('legend', {}, 'Starting clues and puzzle'),
      field('Initial clues (one per line)', hunt.start, 'clues', { list: true }),
      el('p', { class: 'muted' }, 'Questions are optional. With none, the first stop is revealed straight away.'),
      questionsEditor(hunt.start, renderDetails)),
    field('Completion message', hunt, 'finishMessage', { area: true }));
}

async function openEditor(id) {
  closeEditor();
  let record = { id: null, status: 'draft', hunt: newHunt() };
  if (id) {
    try { record = await call(`hunts/${id}`); }
    catch (error) { return fail(error); }
  }
  const mapBox = el('div', { class: 'map', role: 'region', 'aria-label': 'Checkpoint map' });
  const nodes = {
    details: el('div'), stops: el('div'), actions: el('div', { class: 'row' }),
    problems: el('div', { class: 'problems', role: 'alert' }), saveState: el('span', { class: 'muted' }),
  };
  app.replaceChildren(el('div', { class: 'editor' },
    mapBox,
    el('section', { class: 'form' },
      el('button', { type: 'button', class: 'link', onclick: () => {
        if (editor.dirty) editor.back.hidden = false; else showList();
      } }, '← All hunts'),
      (nodes.back = el('p', { class: 'problems', hidden: true }, 'You have unsaved changes. ',
        el('button', { type: 'button', class: 'danger', onclick: showList }, 'Discard and leave'))),
      el('h1', {}, id ? 'Edit hunt' : 'New hunt'),
      nodes.details,
      (nodes.importer = el('div')),
      el('h2', {}, 'Stops, in play order'),
      nodes.stops,
      el('footer', { class: 'savebar' }, nodes.problems, nodes.actions, nodes.saveState))));
  const map = createMap(mapBox, config.map, { onTileError: () => toast('Map tiles aren’t loading.') });
  editor = { ...record, map, layer: L.layerGroup().addTo(map), open: null, dirty: false, busy: false, revision: 0, ...nodes };
  nodes.importer.append(importPanel());
  map.on('click', (event) => {
    const p = event.latlng.wrap();
    addStops([{ lat: Number(p.lat.toFixed(6)), lng: Number(p.lng.toFixed(6)), name: '' }]);
  });
  renderDetails(); renderStops(); renderMarkers(); renderActions(); fitAll();
  return undefined;
}

addEventListener('beforeunload', (event) => { if (editor?.dirty) event.preventDefault(); });

async function boot() {
  try { config = await api('config'); }
  catch (error) { app.replaceChildren(el('p', { class: 'panel' }, error.message)); return; }
  if (sessionStorage.getItem(KEY)) showList(); else showLogin();
}
boot();
