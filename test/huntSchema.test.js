import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanHunt, publishProblems } from '../src/huntSchema.js';

const good = () => ({ title: ' My hunt ', start: { clues: ['go'], questions: [] }, checkpoints: [
  { name: 'A', travelClue: 'walk', lat: 37.3, lng: -121.8, radius: 40, clues: ['look'],
    questions: [{ prompt: 'what?', answers: ['x', ' '] }] }] });

test('trims text, assigns ids and drops blank answers', () => {
  const { hunt, errors } = cleanHunt(good());
  assert.deepEqual(errors, []);
  assert.equal(hunt.title, 'My hunt');
  assert.ok(hunt.checkpoints[0].id && hunt.checkpoints[0].questions[0].id);
  assert.deepEqual(hunt.checkpoints[0].questions[0].answers, ['x']);
  assert.deepEqual(publishProblems(hunt), []);
});
test('unknown fields are dropped', () => {
  const { hunt } = cleanHunt({ ...good(), status: 'published', evil: 1 });
  assert.equal(hunt.evil, undefined);
  assert.equal(hunt.status, undefined);
});
test('rejects a missing title, bad coordinates and non-objects', () => {
  assert.ok(cleanHunt({ ...good(), title: '' }).errors.length);
  const bad = good(); bad.checkpoints[0].lat = 123;
  assert.match(cleanHunt(bad).errors.join(), /latitude/);
  assert.ok(cleanHunt(null).errors.length);
});
test('duplicate ids are replaced', () => {
  const input = good();
  input.checkpoints.push({ ...input.checkpoints[0], id: 'same' });
  input.checkpoints[0].id = 'same';
  const [a, b] = cleanHunt(input).hunt.checkpoints;
  assert.notEqual(a.id, b.id);
});
test('a draft may be incomplete but cannot be published', () => {
  const { hunt, errors } = cleanHunt({ title: 'Draft', checkpoints: [{ lat: 1, lng: 2 }] });
  assert.deepEqual(errors, []);
  assert.ok(publishProblems(hunt).some((p) => /question/.test(p)));
});
test('an empty hunt or a start question without answers cannot be published', () => {
  assert.ok(publishProblems(cleanHunt({ title: 'E' }).hunt).length);
  const input = good(); input.start.questions = [{ prompt: 'q', answers: [] }];
  assert.ok(publishProblems(cleanHunt(input).hunt).some((p) => /Start/.test(p)));
});
test('unfilled template placeholders block publishing', () => {
  const input = good(); input.checkpoints[0].travelClue = 'Find the [LANDMARK] by the river';
  assert.ok(publishProblems(cleanHunt(input).hunt).some((p) => /\[LANDMARK\]/.test(p)));
});
test('every built-in template is blocked until it is filled in', async () => {
  const { TEMPLATES } = await import('../public/shared/templates.js');
  assert.ok(TEMPLATES.length >= 5);
  for (const t of TEMPLATES) {
    const c = { name: 'n', lat: 1, lng: 2, travelClue: t.travelClue, clues: t.clues, questions: t.questions };
    assert.ok(publishProblems(cleanHunt({ title: 'T', checkpoints: [c] }).hunt).length, t.id);
  }
});
test('arrival codes are optional, kept when set, and must not be too short to publish', () => {
  assert.equal(cleanHunt(good()).hunt.checkpoints[0].arrivalCode, '');
  const input = good(); input.checkpoints[0].arrivalCode = '  PALM-42 ';
  assert.equal(cleanHunt(input).hunt.checkpoints[0].arrivalCode, 'PALM-42');
  assert.deepEqual(publishProblems(cleanHunt(input).hunt), []);
  for (const weak of ['ab', '----']) {
    input.checkpoints[0].arrivalCode = weak;
    assert.ok(publishProblems(cleanHunt(input).hunt).some((p) => /arrival code/.test(p)), weak);
  }
});
