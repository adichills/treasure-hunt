// The server-side game rules. Only playerView() output is ever sent to players.
import { evaluateFix } from '../public/shared/geo.js';
import { isCorrect } from '../public/shared/answers.js';
import { normalizeCode } from '../public/shared/codes.js';

export const initialState = () => ({ startSolved: false, arrived: null, completed: [] });

// Progress is stored by checkpoint id so that reordering does not corrupt it.
function position(hunt, state) {
  if (hunt.start.questions.length && !state.startSolved) return { stage: 'start' };
  const checkpoint = hunt.checkpoints.find((c) => !state.completed.includes(c.id));
  if (!checkpoint) return { stage: 'complete' };
  return { stage: state.arrived === checkpoint.id ? 'onsite' : 'travel', checkpoint };
}

const publicQuestions = (questions) => questions.map(({ id, prompt }) => ({ id, prompt }));
const wrongAnswers = (questions, answers) =>
  questions.filter((q) => !isCorrect(answers?.[q.id], q.answers)).map((q) => q.id);

export function playerView(hunt, state) {
  const { stage, checkpoint } = position(hunt, state);
  const numbered = hunt.checkpoints.map((c, i) => ({ ...c, number: i + 1 }));
  const completed = numbered
    .filter((c) => state.completed.includes(c.id))
    .map(({ id, number, name, lat, lng }) => ({ id, number, name, lat, lng }));
  let current = null;
  if (checkpoint) {
    const { id, teaser, travelClue, lat, lng, radius, clues, questions } = checkpoint;
    const number = hunt.checkpoints.indexOf(checkpoint) + 1;
    current = { id, number, teaser, travelClue, lat, lng, radius, hasCode: Boolean(normalizeCode(checkpoint.arrivalCode)) };
    if (stage === 'onsite') current.onsite = { clues, questions: publicQuestions(questions) };
  }
  return {
    title: hunt.title,
    stage,
    total: hunt.checkpoints.length,
    completed,
    current,
    lockedCount: hunt.checkpoints.length - completed.length - (current ? 1 : 0),
    start: stage === 'start' || stage === 'travel'
      ? { clues: hunt.start.clues, questions: stage === 'start' ? publicQuestions(hunt.start.questions) : [] }
      : null,
    finishMessage: stage === 'complete' ? hunt.finishMessage : null,
  };
}

export function submitStart(hunt, state, answers) {
  if (position(hunt, state).stage !== 'start') return { ok: false, error: 'not_current', state };
  const wrong = wrongAnswers(hunt.start.questions, answers);
  if (wrong.length) return { ok: false, error: 'wrong_answer', wrong, state };
  return { ok: true, state: { ...state, startSolved: true } };
}

export function arrive(hunt, state, checkpointId, fix) {
  const { checkpoint } = position(hunt, state);
  if (checkpoint?.id !== checkpointId) return { ok: false, error: 'not_current', state };
  const result = evaluateFix(fix, checkpoint, checkpoint.radius);
  if (result.status !== 'inside') return { ok: false, error: 'location', fix: result, state };
  return { ok: true, fix: result, state: { ...state, arrived: checkpoint.id } };
}

/** The fallback when location fails: a code the organizer hands out at the stop. */
export function arriveWithCode(hunt, state, checkpointId, code) {
  const { checkpoint } = position(hunt, state);
  if (checkpoint?.id !== checkpointId) return { ok: false, error: 'not_current', state };
  const expected = normalizeCode(checkpoint.arrivalCode);
  if (!expected) return { ok: false, error: 'no_code', state };
  if (normalizeCode(code) !== expected) return { ok: false, error: 'wrong_code', state };
  return { ok: true, state: { ...state, arrived: checkpoint.id } };
}

export function submitCheckpoint(hunt, state, checkpointId, answers) {
  const { stage, checkpoint } = position(hunt, state);
  if (checkpoint?.id !== checkpointId) return { ok: false, error: 'not_current', state };
  if (stage !== 'onsite') return { ok: false, error: 'not_arrived', state };
  const wrong = wrongAnswers(checkpoint.questions, answers);
  if (wrong.length) return { ok: false, error: 'wrong_answer', wrong, state };
  return { ok: true, state: { ...state, arrived: null, completed: [...state.completed, checkpoint.id] } };
}
