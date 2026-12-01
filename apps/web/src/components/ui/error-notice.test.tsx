// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiRequestError } from '@/lib/api-client';
import { renderEs } from '../index-data/test-utils';
import { ErrorNotice } from './error-notice';

const apiError = new ApiRequestError(
  409,
  'CONTRACT_OVERLAP',
  'Ya hay un contrato vigente en esa propiedad',
  { message: 'Ya hay un contrato vigente en esa propiedad', correlationId: 'corr-abc-123' },
);

describe('ErrorNotice', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('muestra mensaje, código y referencia de un error de la API con role=alert', () => {
    renderEs(<ErrorNotice error={apiError} />);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Ya hay un contrato vigente en esa propiedad');
    expect(alert).toHaveTextContent('Código: CONTRACT_OVERLAP');
    expect(alert).toHaveTextContent('Referencia: corr-abc-123');
  });

  it('CP-2777 (B4) — una emisión sin resolver enlaza a la pantalla de emisiones sin resolver; otro error no', () => {
    const unresolved = new ApiRequestError(409, 'PAYMENT_INVOICE_RESULT_UNKNOWN', 'x', { message: 'x', correlationId: 'c-1' });
    const { unmount } = renderEs(<ErrorNotice error={unresolved} />);
    expect(screen.getByRole('link', { name: 'Ver las emisiones sin resolver' })).toHaveAttribute('href', expect.stringContaining('/configuracion/fiscal'));
    expect(screen.getByRole('alert')).toHaveTextContent('Configuración fiscal');
    unmount();
    renderEs(<ErrorNotice error={apiError} />);
    expect(screen.queryByRole('link', { name: 'Ver las emisiones sin resolver' })).not.toBeInTheDocument();
  });

  it('CP-3837 — un locador que cobra en una cuenta quitada se explica en el idioma, con la cantidad que trae `params`', () => {
    const error = new ApiRequestError(409, 'LESSOR_BANK_ACCOUNT_DELETED', 'x', { message: 'x', params: { count: 2 }, items: [] });
    renderEs(<ErrorNotice error={error} />);
    expect(screen.getByRole('alert')).toHaveTextContent('cobra en una cuenta eliminada');
    expect(screen.getByRole('alert')).toHaveTextContent('Locadores afectados: 2');
  });

  it('CP-1740 — el alta con el CUIT o la referencia de un eliminado muestra el texto localizado', () => {
    const cuit = new ApiRequestError(409, 'PERSON_CUIT_BELONGS_TO_DELETED', 'A deleted record already uses that cuit', {
      message: 'A deleted record already uses that cuit',
      personId: 'pe-9',
    });
    const { unmount } = renderEs(<ErrorNotice error={cuit} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Ya existe una persona eliminada con ese CUIT');
    unmount();
    const ref = new ApiRequestError(409, 'PROPERTY_EXTERNAL_REF_BELONGS_TO_DELETED', 'x', { message: 'x' });
    renderEs(<ErrorNotice error={ref} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Ya existe una propiedad eliminada con esa referencia externa');
  });

  it('copia la referencia al portapapeles y lo avisa un momento', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    renderEs(<ErrorNotice error={apiError} />);
    await user.click(screen.getByRole('button', { name: 'Copiar referencia' }));
    expect(writeText).toHaveBeenCalledWith('corr-abc-123');
    expect(await screen.findByRole('button', { name: 'Copiada' })).toBeInTheDocument();
    await act(async () => {
      vi.advanceTimersByTime(2100);
    });
    expect(screen.getByRole('button', { name: 'Copiar referencia' })).toBeInTheDocument();
  });

  it('si el portapapeles falla no rompe ni dice copiada', async () => {
    const user = userEvent.setup();
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockRejectedValue(new Error('denegado')) },
      configurable: true,
    });
    renderEs(<ErrorNotice error={apiError} />);
    await user.click(screen.getByRole('button', { name: 'Copiar referencia' }));
    expect(screen.getByRole('button', { name: 'Copiar referencia' })).toBeInTheDocument();
  });

  it('un código genérico usa su texto localizado en lugar del de la API', () => {
    const err = new ApiRequestError(500, 'INTERNAL_ERROR', 'Internal server error', {});
    renderEs(<ErrorNotice error={err} />);
    expect(screen.getByRole('alert')).toHaveTextContent('El servidor tuvo un problema');
    expect(screen.queryByText('Internal server error')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('un error sin código ni referencia muestra solo el mensaje', () => {
    renderEs(<ErrorNotice error={new ApiRequestError(0, '', 'Sin conexión')} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Sin conexión');
    expect(screen.queryByText(/Código/)).not.toBeInTheDocument();
  });

  it('un Error común usa el texto de reemplazo si se da, y si no su mensaje', () => {
    const { unmount } = renderEs(<ErrorNotice error={new Error('boom')} fallback="No se pudo guardar" />);
    expect(screen.getByRole('alert')).toHaveTextContent('No se pudo guardar');
    unmount();
    renderEs(<ErrorNotice error={new Error('boom')} />);
    expect(screen.getByRole('alert')).toHaveTextContent('boom');
  });

  it('un texto se muestra tal cual y cualquier otra cosa cae al genérico', () => {
    const { unmount } = renderEs(<ErrorNotice error="Falló la carga" />);
    expect(screen.getByRole('alert')).toHaveTextContent('Falló la carga');
    unmount();
    renderEs(<ErrorNotice error={undefined} className="mi-clase" />);
    expect(screen.getByRole('alert')).toHaveTextContent('Ocurrió un error inesperado.');
    expect(screen.getByRole('alert')).toHaveClass('mi-clase');
  });
});
