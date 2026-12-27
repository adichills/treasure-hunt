export function normalizeAnswer(value) {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFKD').replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, ' ')
    .trim()
    .replace(/^(the|a|an) (?=.)/, '');
}

export function isCorrect(given, accepted) {
  const guess = normalizeAnswer(given);
  return guess !== '' && accepted.some((answer) => normalizeAnswer(answer) === guess);
}
