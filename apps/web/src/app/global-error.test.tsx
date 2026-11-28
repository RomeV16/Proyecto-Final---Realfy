// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import GlobalError from './global-error';

describe('CP-1562: la pantalla de error del layout raíz no depende de mensajes', () => {
  it('muestra el texto fijo en los dos idiomas y reintenta', async () => {
    const reset = vi.fn();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<GlobalError error={new Error('falló el layout')} reset={reset} />, { container: document.documentElement });
    expect(screen.getByText('No pudimos mostrar esta pantalla')).toBeInTheDocument();
    expect(screen.getByText("We couldn't show this screen")).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar · Retry' }));
    expect(reset).toHaveBeenCalledTimes(1);
  });
});
