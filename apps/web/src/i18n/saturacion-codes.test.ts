// @vitest-environment node
import { describe, expect, it } from 'vitest';
import es from './messages/es.json';
import en from './messages/en.json';

/** CP-4123: los dos rechazos de la protección contra la saturación se muestran con un mensaje de reintentar en ambos idiomas. */
describe('errors.codes traduce los rechazos por saturación (CP-4123)', () => {
  it.each([
    ['es', es, /volvé a intentar/],
    ['en', en, /try again/],
  ])('%s trae SERVER_BUSY y REQUEST_TIMEOUT con la indicación de reintentar', (_lang, messages, retry) => {
    const codes = (messages as { errors: { codes: Record<string, string> } }).errors.codes;
    for (const code of ['SERVER_BUSY', 'REQUEST_TIMEOUT']) expect(codes[code]).toMatch(retry);
  });
});
