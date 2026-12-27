import { validCoord } from '../public/shared/geo.js';
import { normalizeAnswer } from '../public/shared/answers.js';
import { MIN_CODE_LENGTH, normalizeCode } from '../public/shared/codes.js';

export const LIMITS = { checkpoints: 30, questions: 8, answers: 12, clues: 8, minRadius: 15, maxRadius: 500 };

const text = (value, max = 500) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const list = (value) => (Array.isArray(value) ? value : []);
const lines = (value) => list(value).map((v) => text(v, 1000)).filter(Boolean).slice(0, LIMITS.clues);

function makeId(candidate, used) {
  let id = /^[\w-]{1,40}$/.test(candidate ?? '') ? candidate : '';
  while (!id || used.has(id)) id = crypto.randomUUID().slice(0, 8);
  used.add(id);
  return id;
}

const cleanQuestion = (used) => (q) => ({
  id: makeId(q?.id, used),
  prompt: text(q?.prompt),
  answers: list(q?.answers).map((a) => text(a, 200)).filter(normalizeAnswer).slice(0, LIMITS.answers),
  hint: text(q?.hint, 300),
});
const cleanQuestions = (value, used) => list(value).slice(0, LIMITS.questions).map(cleanQuestion(used));
// The puzzle is optional: a stop without one shows its location straight away.
const cleanPuzzle = (value, used) =>
  (text(value?.prompt) || list(value?.answers).some((a) => text(a)) || text(value?.hint) ? cleanQuestion(used)(value) : null);

/** Copies only known fields. Errors block saving; see publishProblems for what blocks play. */
export function cleanHunt(input) {
  if (!input || typeof input !== 'object') return { hunt: null, errors: ['Hunt must be an object.'] };
  const errors = [];
  const used = new Set();
  if (list(input.checkpoints).length > LIMITS.checkpoints) errors.push(`At most ${LIMITS.checkpoints} checkpoints.`);
  const checkpoints = list(input.checkpoints).slice(0, LIMITS.checkpoints).map((c, i) => {
    const lat = c?.lat;
    const lng = c?.lng;
    if (!validCoord(lat, lng)) errors.push(`Checkpoint ${i + 1}: latitude or longitude is missing or out of range.`);
    const radius = Number.isFinite(c?.radius) ? c.radius : 50;
    return {
      id: makeId(c?.id, used),
      name: text(c?.name, 120),
      teaser: text(c?.teaser, 120),
      travelClue: text(c?.travelClue, 1000),
      lat,
      lng,
      radius: Math.min(LIMITS.maxRadius, Math.max(LIMITS.minRadius, Math.round(radius))),
      clues: lines(c?.clues),
      arrivalCode: text(c?.arrivalCode, 20),
      puzzle: cleanPuzzle(c?.puzzle, used),
      questions: cleanQuestions(c?.questions, used),
    };
  });
  const hunt = {
    title: text(input.title, 120),
    description: text(input.description, 1000),
    finishMessage: text(input.finishMessage, 1000),
    start: { clues: lines(input.start?.clues), questions: cleanQuestions(input.start?.questions, used) },
    checkpoints,
  };
  if (!hunt.title) errors.push('Give the hunt a title.');
  return { hunt, errors };
}

const questionProblem = (q) => !q.prompt || !q.answers.length;

export function publishProblems(hunt) {
  const problems = [];
  if (!hunt.checkpoints.length) problems.push('Add at least one checkpoint.');
  if (hunt.start.questions.some(questionProblem)) problems.push('Start: every question needs a prompt and an accepted answer.');
  hunt.checkpoints.forEach((c, i) => {
    const label = `Checkpoint ${i + 1}`;
    if (!c.name) problems.push(`${label}: add a name.`);
    if (!c.travelClue) problems.push(`${label}: add a travel clue.`);
    if (c.arrivalCode && normalizeCode(c.arrivalCode).length < MIN_CODE_LENGTH) {
      problems.push(`${label}: the arrival code needs at least ${MIN_CODE_LENGTH} letters or numbers.`);
    }
    if (c.puzzle && questionProblem(c.puzzle)) problems.push(`${label}: the location puzzle needs a prompt and an accepted answer.`);
    if (!c.questions.length) problems.push(`${label}: add at least one on-site question.`);
    else if (c.questions.some(questionProblem)) problems.push(`${label}: every question needs a prompt and an accepted answer.`);
  });
  const placeholder = JSON.stringify(hunt).match(/\[[A-Z][A-Z ,]{2,}\]/)?.[0];
  if (placeholder) problems.push(`Replace the template placeholder ${placeholder} with real text.`);
  return problems;
}
