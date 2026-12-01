// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { useLinkToken } from './link-token';

function Probe() {
  const token = useLinkToken();
  return <p>{token === undefined ? 'leyendo' : token === null ? 'sin token' : `token:${token}`}</p>;
}

describe('Token de un enlace de un solo uso (CP-3660)', () => {
  afterEach(() => window.history.replaceState(null, '', '/'));

  it('CP-3660 — lo lee del fragmento (#t=) y lo borra de la dirección enseguida', async () => {
    window.history.replaceState(null, '', '/es/auth/accept-invitation?otro=1#t=abc%2Bdef');
    render(<Probe />);
    expect(await screen.findByText('token:abc+def')).toBeInTheDocument();
    expect(window.location.hash).toBe('');
    expect(window.location.search).toBe('?otro=1');
  });

  it('CP-3660 — un enlace de antes, con ?token=, también sirve y también se borra', async () => {
    window.history.replaceState(null, '', '/es/auth/accept-invitation?token=viejo&otro=1');
    render(<Probe />);
    expect(await screen.findByText('token:viejo')).toBeInTheDocument();
    expect(window.location.search).toBe('?otro=1');
  });

  it('CP-3660 — sin token en el enlace, null', async () => {
    window.history.replaceState(null, '', '/es/auth/accept-invitation');
    render(<Probe />);
    expect(await screen.findByText('sin token')).toBeInTheDocument();
  });
});
