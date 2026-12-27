import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isCorrect } from '../public/shared/answers.js';

test('ignores case, accents, punctuation and extra spaces', () => {
  assert.ok(isCorrect('  SAN   jose! ', ['San José']));
  assert.ok(isCorrect('plaza de cesar chavez', ['Plaza de César Chávez']));
});
test('ignores a leading article', () => assert.ok(isCorrect('The California', ['California'])));
test('any accepted answer counts', () => assert.ok(isCorrect('CA', ['California', 'CA'])));
test('partial answers do not count', () => assert.ok(!isCorrect('San', ['San José'])));
test('empty or non-string input never matches', () => {
  assert.ok(!isCorrect('', ['']));
  assert.ok(!isCorrect('!!!', ['???']));
  assert.ok(!isCorrect(undefined, ['x']));
  assert.ok(!isCorrect({}, ['[object Object]']));
});
test('keeps non-Latin answers distinct', () => {
  assert.ok(isCorrect('東京', ['東京']));
  assert.ok(!isCorrect('京都', ['東京']));
});
