import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initialState, playerView, arrive, arriveWithCode, submitRiddle, submitCheckpoint } from '../src/progression.js';
import { cleanHunt, publishProblems } from '../src/huntSchema.js';

const stop = (id, lat, puzzle) => ({
  id, name: `Secret ${id}`, teaser: `Teaser ${id}`, travelClue: `Travel ${id}`, lat, lng: -121.89, radius: 40,
  arrivalCode: 'PALM-42', clues: [`Onsite ${id}`], puzzle,
  questions: [{ id: `q-${id}`, prompt: `Prompt ${id}`, answers: ['alpha'], hint: 'Onsite hint' }],
});
const riddle = { id: 'r-a', prompt: 'What am I?', answers: ['palm'], hint: 'Fronds' };
const hunt = { title: 'T', finishMessage: 'Done', start: { clues: [], questions: [] },
  checkpoints: [stop('a', 37.33, riddle), stop('b', 37.34, null)] };
const at = (lat) => ({ lat, lng: -121.89, accuracy: 5 });
const solved = () => submitRiddle(hunt, initialState(), 'a', { 'r-a': 'Palm' }).state;
const text = (view) => JSON.stringify(view);

test('a stop with a puzzle hides its location until the puzzle is solved', () => {
  const view = playerView(hunt, initialState());
  assert.equal(view.stage, 'clue');
  assert.equal(view.current.travelClue, 'Travel a');
  assert.equal(view.current.puzzle.prompt, 'What am I?');
  for (const secret of ['37.33', '-121.89', 'Teaser', 'radius', '"answers"', 'palm', 'Fronds']) {
    assert.ok(!text(view).includes(secret), secret);
  }
});
test('the location cannot be unlocked before the puzzle, by GPS or code', () => {
  assert.equal(arrive(hunt, initialState(), 'a', at(37.33)).error, 'not_current');
  assert.equal(arriveWithCode(hunt, initialState(), 'a', 'PALM-42').error, 'not_current');
});
test('solving the puzzle reveals the location', () => {
  const view = playerView(hunt, solved());
  assert.equal(view.stage, 'travel');
  assert.equal(view.current.lat, 37.33);
});
test('a stop without a puzzle reveals its location straight away', () => {
  let state = arrive(hunt, solved(), 'a', at(37.33)).state;
  state = submitCheckpoint(hunt, state, 'a', { 'q-a': 'alpha' }).state;
  assert.equal(playerView(hunt, state).stage, 'travel');
});
test('a player already on site is not sent back when a puzzle is added', () => {
  assert.equal(playerView(hunt, { ...initialState(), arrived: 'a' }).stage, 'onsite');
});
test('a hint appears after two wrong answers and clears when the game moves on', () => {
  let state = initialState();
  state = submitRiddle(hunt, state, 'a', { 'r-a': 'oak' }).state;
  assert.equal(playerView(hunt, state).current.puzzle.hint, undefined);
  state = submitRiddle(hunt, state, 'a', { 'r-a': 'fir' }).state;
  assert.equal(playerView(hunt, state).current.puzzle.hint, 'Fronds');
  state = submitRiddle(hunt, state, 'a', { 'r-a': 'palm' }).state;
  assert.equal(state.misses, undefined);
});
test('on-site hints work the same way', () => {
  let state = arrive(hunt, solved(), 'a', at(37.33)).state;
  for (let i = 0; i < 2; i++) state = submitCheckpoint(hunt, state, 'a', { 'q-a': 'no' }).state;
  assert.equal(playerView(hunt, state).current.onsite.questions[0].hint, 'Onsite hint');
});
test('puzzle and hint survive saving, and a half-written puzzle blocks publishing', () => {
  const clean = cleanHunt(hunt).hunt;
  assert.equal(clean.checkpoints[0].puzzle.hint, 'Fronds');
  assert.equal(clean.checkpoints[1].puzzle, null);
  assert.equal(clean.checkpoints[0].questions[0].hint, 'Onsite hint');
  assert.deepEqual(publishProblems(clean), []);
  const half = cleanHunt({ ...hunt, checkpoints: [stop('a', 1, { prompt: 'Huh?', answers: [] })] }).hunt;
  assert.ok(publishProblems(half).some((p) => /puzzle/.test(p)));
});
