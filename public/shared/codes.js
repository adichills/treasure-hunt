// Arrival codes: an organizer-issued fallback for players whose GPS fails.
export const MIN_CODE_LENGTH = 4;
// No 0/O or 1/I/L, so a code survives being read aloud or copied from a card.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export const normalizeCode = (value) =>
  (typeof value === 'string' ? value.toUpperCase().replace(/[^A-Z0-9]/g, '') : '');

export const generateCode = (length = 6) =>
  Array.from(crypto.getRandomValues(new Uint32Array(length)), (n) => ALPHABET[n % ALPHABET.length]).join('');
