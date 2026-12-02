// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import es from '@/i18n/messages/es.json';

const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));
vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));

import { GenerationProgress } from './generation-progress';

const job = (extra: Record<string, unknown>) => ({
  jobId: 'j1',
  status: 'EnCurso',
  total: null,
  processed: 0,
  progress: null,
  result: null,
  error: null,
  ...extra,
});

function mount(onFinished = vi.fn(), onDismiss = vi.fn()) {
  render(
    <NextIntlClientProvider locale="es" messages={es}>
      <GenerationProgress jobId="j1" onFinished={onFinished} onDismiss={onDismiss} pollMs={5} />
    </NextIntlClientProvider>,
  );
  return { onFinished, onDismiss };
}

describe('GenerationProgress', () => {
  beforeEach(() => apiClient.mockReset());
  afterEach(() => vi.restoreAllMocks());

  it('CP-4645 — muestra que prepara y luego el avance con su barra, y al terminar entrega el resumen', async () => {
    const summary = { created: 3, skipped: 0 };
    apiClient
      .mockResolvedValueOnce(job({}))
      .mockResolvedValueOnce(job({ total: 4, processed: 1, progress: 25 }))
      .mockResolvedValue(job({ status: 'Terminada', total: 4, processed: 4, progress: 100, result: summary }));
    const { onFinished } = mount();
    expect(await screen.findByText('Preparando la generación…')).toBeInTheDocument();
    expect(await screen.findByText('Generando liquidaciones: 1 de 4 contratos')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Avance de la generación' })).toHaveAttribute('aria-valuenow', '25');
    await vi.waitFor(() => expect(onFinished).toHaveBeenCalledWith(summary));
    expect(apiClient).toHaveBeenCalledWith('/liquidaciones/generate/j1');
    expect(onFinished).toHaveBeenCalledTimes(1);
  });

  it('CP-4647 — si la generación falla, lo dice con el motivo y deja cerrar el aviso', async () => {
    apiClient.mockResolvedValue(job({ status: 'Fallida', error: 'GENERATION_ABANDONED' }));
    const { onFinished, onDismiss } = mount();
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo completar la generación del mes');
    expect(screen.getByRole('alert')).toHaveTextContent('La generación se interrumpió varias veces');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Cerrar' }));
    expect(onDismiss).toHaveBeenCalled();
    expect(onFinished).not.toHaveBeenCalled();
  });

  it('CP-4647 — tras varias consultas seguidas fallidas avisa que se perdió el contacto y deja de consultar', async () => {
    apiClient.mockRejectedValue(new Error('red'));
    mount();
    expect(await screen.findByRole('alert')).toHaveTextContent('Perdimos el contacto con el servidor');
    const calls = apiClient.mock.calls.length;
    await new Promise((r) => setTimeout(r, 40));
    expect(apiClient.mock.calls.length).toBe(calls);
  });

  it('CP-4640 — una consulta que falla una vez no corta el seguimiento', async () => {
    apiClient
      .mockRejectedValueOnce(new Error('red'))
      .mockResolvedValue(job({ status: 'Terminada', total: 1, processed: 1, progress: 100, result: { created: 1, skipped: 0 } }));
    const { onFinished } = mount();
    await vi.waitFor(() => expect(onFinished).toHaveBeenCalledWith({ created: 1, skipped: 0 }));
  });
});
