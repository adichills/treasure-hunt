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
  if (state.arrived === checkpoint.id) return { stage: 'onsite', checkpoint };
  if (checkpoint.puzzle && state.revealed !== checkpoint.id) return { stage: 'clue', checkpoint };
  return { stage: 'travel', checkpoint };
}

export const MISSES_BEFORE_HINT = 2;

// A hint is only sent once the player has missed that question enough times.
const publicQuestion = (state) => ({ id, prompt, hint }) =>
  (hint && (state.misses?.[id] ?? 0) >= MISSES_BEFORE_HINT ? { id, prompt, hint } : { id, prompt });

// Checks every question. Misses are counted per question and forgotten once the step is passed.
function attempt(questions, answers, state, passed) {
  const wrong = questions.filter((q) => !isCorrect(answers?.[q.id], q.answers)).map((q) => q.id);
  if (!wrong.length) {
    const { misses, ...rest } = state;
    return { ok: true, state: { ...rest, ...passed } };
  }
  const misses = { ...state.misses };
  for (const id of wrong) misses[id] = (misses[id] ?? 0) + 1;
  return { ok: false, error: 'wrong_answer', wrong, state: { ...state, misses } };
}

export function playerView(hunt, state) {
  const { stage, checkpoint } = position(hunt, state);
  const numbered = hunt.checkpoints.map((c, i) => ({ ...c, number: i + 1 }));
  const completed = numbered
    .filter((c) => state.completed.includes(c.id))
    .map(({ id, number, name, lat, lng }) => ({ id, number, name, lat, lng }));
  let current = null;
  if (checkpoint) {
    const { id, teaser, travelClue, lat, lng, radius, clues, questions, puzzle } = checkpoint;
    const number = hunt.checkpoints.indexOf(checkpoint) + 1;
    // Until the puzzle is solved, nothing that places or names the stop leaves the server.
    current = stage === 'clue'
      ? { id, number, travelClue, puzzle: publicQuestion(state)(puzzle) }
      : { id, number, teaser, travelClue, lat, lng, radius, hasCode: Boolean(normalizeCode(checkpoint.arrivalCode)) };
    if (stage === 'onsite') current.onsite = { clues, questions: questions.map(publicQuestion(state)) };
  }
  return {
    title: hunt.title,
    stage,
    total: hunt.checkpoints.length,
    completed,
    current,
    rehearsal: Boolean(state.rehearsal),
    lockedCount: hunt.checkpoints.length - completed.length - (current ? 1 : 0),
    start: stage === 'start' || stage === 'travel'
      ? { clues: hunt.start.clues, questions: stage === 'start' ? hunt.start.questions.map(publicQuestion(state)) : [] }
      : null,
    finishMessage: stage === 'complete' ? hunt.finishMessage : null,
  };
}

export function submitStart(hunt, state, answers) {
  if (position(hunt, state).stage !== 'start') return { ok: false, error: 'not_current', state };
  return attempt(hunt.start.questions, answers, state, { startSolved: true });
}

export function submitRiddle(hunt, state, checkpointId, answers) {
  const { stage, checkpoint } = position(hunt, state);
  if (checkpoint?.id !== checkpointId || stage !== 'clue') return { ok: false, error: 'not_current', state };
  return attempt([checkpoint.puzzle], answers, state, { revealed: checkpoint.id });
}

export function arrive(hunt, state, checkpointId, fix) {
  const { stage, checkpoint } = position(hunt, state);
  if (checkpoint?.id !== checkpointId || stage === 'clue') return { ok: false, error: 'not_current', state };
  const result = evaluateFix(fix, checkpoint, checkpoint.radius);
  if (result.status !== 'inside') return { ok: false, error: 'location', fix: result, state };
  return { ok: true, fix: result, state: { ...state, arrived: checkpoint.id } };
}

/** The fallback when location fails: a code the organizer hands out at the stop. */
export function arriveWithCode(hunt, state, checkpointId, code) {
  const { stage, checkpoint } = position(hunt, state);
  // Only while travelling, so every code comparison is one the stop cap counts.
  if (checkpoint?.id !== checkpointId || stage !== 'travel') return { ok: false, error: 'not_current', state };
  const expected = normalizeCode(checkpoint.arrivalCode);
  if (!expected) return { ok: false, error: 'no_code', state };
  if (normalizeCode(code) !== expected) return { ok: false, error: 'wrong_code', state };
  return { ok: true, state: { ...state, arrived: checkpoint.id } };
}

export function submitCheckpoint(hunt, state, checkpointId, answers) {
  const { stage, checkpoint } = position(hunt, state);
  if (checkpoint?.id !== checkpointId) return { ok: false, error: 'not_current', state };
  if (stage !== 'onsite') return { ok: false, error: 'not_arrived', state };
  return attempt(checkpoint.questions, answers, state, { arrived: null, completed: [...state.completed, checkpoint.id] });
}
