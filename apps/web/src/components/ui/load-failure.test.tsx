// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '../index-data/test-utils';
import { ApiRequestError } from '@/lib/api-client';
import { LoadFailure, loadFailureKind } from './load-failure';

describe('LoadFailure', () => {
  it('distingue no encontrado, sin permiso y error de carga', () => {
    expect(loadFailureKind(new ApiRequestError(404, 'NF', 'x'))).toBe('notFound');
    expect(loadFailureKind(new ApiRequestError(403, 'FORBIDDEN', 'x'))).toBe('forbidden');
    expect(loadFailureKind(new ApiRequestError(500, 'X', 'x'))).toBe('error');
    expect(loadFailureKind(new Error('red'))).toBe('error');
    expect(loadFailureKind(null)).toBe('error');
  });

  it('CP-2106 — un 404 dice que no existe y no ofrece reintentar', () => {
    renderEs(<LoadFailure error={new ApiRequestError(404, 'NF', 'x')} onRetry={vi.fn()} notFoundTitle="Ficha no encontrada" />);
    expect(screen.getByText('Ficha no encontrada')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reintentar' })).not.toBeInTheDocument();
  });

  it('CP-2106 — un 403 avisa que falta permiso', () => {
    renderEs(<LoadFailure error={new ApiRequestError(403, 'FORBIDDEN', 'x')} onRetry={vi.fn()} notFoundTitle="Ficha no encontrada" />);
    expect(screen.getByText('Tu rol no tiene permiso para ver esto.')).toBeInTheDocument();
    expect(screen.queryByText('Ficha no encontrada')).not.toBeInTheDocument();
  });

  it('CP-2106 — cualquier otro error muestra el mensaje y reintenta', async () => {
    const onRetry = vi.fn();
    renderEs(<LoadFailure error={new ApiRequestError(500, 'INTERNAL_ERROR', 'Falló el servidor')} onRetry={onRetry} notFoundTitle="Ficha no encontrada" />);
    expect(screen.getByText('No pudimos cargar la información.')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
