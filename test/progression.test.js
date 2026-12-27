import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initialState, playerView, submitStart, arrive, arriveWithCode, submitCheckpoint } from '../src/progression.js';

const checkpoint = (id, lat, answer) => ({
  id, name: `Secret ${id}`, teaser: `Teaser ${id}`, travelClue: `Travel ${id}`, lat, lng: -121.89, radius: 40,
  clues: [`Onsite clue ${id}`], questions: [{ id: `q-${id}`, prompt: `Prompt ${id}`, answers: [answer] }],
});
const hunt = {
  id: 'h', title: 'T', description: '', finishMessage: 'Done!',
  start: { clues: ['Begin'], questions: [{ id: 'q-s', prompt: '2+2?', answers: ['4'] }] },
  checkpoints: [checkpoint('a', 37.33, 'alpha'), checkpoint('b', 37.34, 'beta')],
};
const at = (lat) => ({ lat, lng: -121.89, accuracy: 5 });
const started = () => submitStart(hunt, initialState(), { 'q-s': '4' }).state;
const leaks = (view, ...secrets) => secrets.filter((s) => JSON.stringify(view).includes(s));

test('before the start puzzle no checkpoint is revealed', () => {
  const view = playerView(hunt, initialState());
  assert.equal(view.stage, 'start');
  assert.equal(view.lockedCount, 2);
  assert.equal(view.current, null);
  assert.deepEqual(leaks(view, '37.33', 'Teaser', 'Secret', '"answers"'), []);
});
test('a wrong start answer changes nothing and names the question', () => {
  const r = submitStart(hunt, initialState(), { 'q-s': '5' });
  assert.equal(r.ok, false);
  assert.deepEqual(r.wrong, ['q-s']);
  assert.equal(playerView(hunt, r.state).stage, 'start');
});
test('a hunt without start questions reveals the first stop immediately', () => {
  const open = { ...hunt, start: { clues: [], questions: [] } };
  assert.equal(playerView(open, initialState()).stage, 'travel');
});
test('travel stage shows only the current location, without on-site content', () => {
  const view = playerView(hunt, started());
  assert.equal(view.stage, 'travel');
  assert.equal(view.current.lat, 37.33);
  assert.equal(view.lockedCount, 1);
  assert.deepEqual(leaks(view, '37.34', 'Onsite', 'Prompt a', 'Teaser b', 'Secret', 'alpha'), []);
});
test('being far away does not unlock the on-site content', () => {
  const r = arrive(hunt, started(), 'a', at(37.36));
  assert.equal(r.ok, false);
  assert.equal(r.fix.status, 'outside');
  assert.equal(playerView(hunt, r.state).stage, 'travel');
});
test('arriving unlocks questions but never the accepted answers', () => {
  const r = arrive(hunt, started(), 'a', at(37.33));
  const view = playerView(hunt, r.state);
  assert.equal(view.stage, 'onsite');
  assert.equal(view.current.onsite.questions[0].prompt, 'Prompt a');
  assert.deepEqual(leaks(view, 'alpha', 'Teaser b'), []);
});
test('cannot skip ahead to a locked checkpoint', () => {
  assert.equal(arrive(hunt, started(), 'b', at(37.34)).error, 'not_current');
  assert.equal(submitCheckpoint(hunt, started(), 'b', { 'q-b': 'beta' }).error, 'not_current');
});
test('cannot answer before arriving', () => {
  assert.equal(submitCheckpoint(hunt, started(), 'a', { 'q-a': 'alpha' }).error, 'not_arrived');
});
test('cannot arrive or answer before the start puzzle', () => {
  assert.equal(arrive(hunt, initialState(), 'a', at(37.33)).error, 'not_current');
});
test('solving each stop reveals the next and ends in completion', () => {
  let state = arrive(hunt, started(), 'a', at(37.33)).state;
  state = submitCheckpoint(hunt, state, 'a', { 'q-a': 'ALPHA' }).state;
  let view = playerView(hunt, state);
  assert.equal(view.current.id, 'b');
  assert.equal(view.completed[0].name, 'Secret a');
  state = arrive(hunt, state, 'b', at(37.34)).state;
  state = submitCheckpoint(hunt, state, 'b', { 'q-b': 'beta' }).state;
  view = playerView(hunt, state);
  assert.equal(view.stage, 'complete');
  assert.equal(view.finishMessage, 'Done!');
  assert.equal(view.completed.length, 2);
});
test('submitting the same stop twice does not advance twice', () => {
  let state = arrive(hunt, started(), 'a', at(37.33)).state;
  state = submitCheckpoint(hunt, state, 'a', { 'q-a': 'alpha' }).state;
  const again = submitCheckpoint(hunt, state, 'a', { 'q-a': 'alpha' });
  assert.equal(again.error, 'not_current');
  assert.deepEqual(again.state.completed, ['a']);
});
test('progress survives the organizer reordering stops', () => {
  let state = arrive(hunt, started(), 'a', at(37.33)).state;
  state = submitCheckpoint(hunt, state, 'a', { 'q-a': 'alpha' }).state;
  const reordered = { ...hunt, checkpoints: [...hunt.checkpoints].reverse() };
  assert.equal(playerView(reordered, state).current.id, 'b');
});

const coded = { ...hunt, checkpoints: [{ ...hunt.checkpoints[0], arrivalCode: 'PALM-42' }, hunt.checkpoints[1]] };

test('the right arrival code unlocks the current stop, ignoring case and punctuation', () => {
  const r = arriveWithCode(coded, started(), 'a', ' palm 42 ');
  assert.equal(r.ok, true);
  assert.equal(playerView(coded, r.state).stage, 'onsite');
});
test('a wrong or empty arrival code unlocks nothing', () => {
  for (const code of ['PALM-43', '', undefined, {}]) {
    const r = arriveWithCode(coded, started(), 'a', code);
    assert.equal(r.error, 'wrong_code', JSON.stringify(code));
    assert.equal(playerView(coded, r.state).stage, 'travel');
  }
});
test('a stop without a code cannot be unlocked by one', () => {
  assert.equal(arriveWithCode(hunt, started(), 'a', '').error, 'no_code');
});
test('codes cannot be used on a locked stop or before the start puzzle', () => {
  assert.equal(arriveWithCode(coded, started(), 'b', 'PALM-42').error, 'not_current');
  assert.equal(arriveWithCode(coded, initialState(), 'a', 'PALM-42').error, 'not_current');
});
test('players learn that a code exists but never what it is', () => {
  const view = playerView(coded, started());
  assert.equal(view.current.hasCode, true);
  assert.deepEqual(leaks(view, 'PALM', '42"'), []);
  assert.equal(playerView(hunt, started()).current.hasCode, false);
});
test('a player already on site cannot test arrival codes', () => {
  const onsite = arrive(coded, started(), 'a', at(37.33)).state;
  for (const code of ['PALM-42', 'nope']) assert.equal(arriveWithCode(coded, onsite, 'a', code).error, 'not_current', code);
});
