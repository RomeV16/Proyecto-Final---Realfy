// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { clearStoredUser } from './api-client';
import { WIZARD_DRAFT_PREFIX } from './wizard-draft';

describe('clearStoredUser (CP-2060)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('al salir de la sesión se borran el usuario y el borrador del asistente de contratos de cualquier usuario', () => {
    window.localStorage.setItem('user', '{"id":"u1"}');
    window.sessionStorage.setItem(`${WIZARD_DRAFT_PREFIX}:t1:u1`, '{"form":{}}');
    window.sessionStorage.setItem(`${WIZARD_DRAFT_PREFIX}:t1:u2`, '{"form":{}}');
    window.sessionStorage.setItem('otra-cosa', 'queda');

    clearStoredUser();

    expect(window.localStorage.getItem('user')).toBeNull();
    expect(window.sessionStorage.getItem(`${WIZARD_DRAFT_PREFIX}:t1:u1`)).toBeNull();
    expect(window.sessionStorage.getItem(`${WIZARD_DRAFT_PREFIX}:t1:u2`)).toBeNull();
    expect(window.sessionStorage.getItem('otra-cosa')).toBe('queda');
  });
});
