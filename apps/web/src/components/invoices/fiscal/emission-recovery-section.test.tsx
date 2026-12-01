// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '../../index-data/test-utils';

const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));

import { ApiRequestError } from '@/lib/api-client';
import { EmissionRecoverySection } from './emission-recovery-section';

const ISSUERS = [
  { id: 'iss-1', cuit: '30000000031', businessName: 'Inmobiliaria Demo', fiscalCondition: 'ResponsableInscripto', delegationStatus: 'Active', isSelf: true, isActive: true, puntosDeVenta: [] },
] as never;

const attempt = (overrides: Record<string, unknown> = {}) => ({
  id: 'a-1',
  issuerId: 'iss-1',
  puntoDeVenta: 1,
  cbteTipo: 1,
  environment: 'produccion',
  numero: 7,
  status: 'SinGuardar',
  cae: '70000000000001',
  impTotal: '1210.00',
  lastError: 'conexión perdida',
  ...overrides,
});

beforeEach(() => apiClient.mockReset());

describe('CP-2360: EmissionRecoverySection', () => {
  it('lista las emisiones sin resolver con su estado y deja reintentar la conciliación', async () => {
    apiClient.mockResolvedValueOnce([attempt(), attempt({ id: 'a-2', numero: null, status: 'EnCurso', lastError: null })]);
    renderEs(<EmissionRecoverySection issuers={ISSUERS} />);
    expect(await screen.findByText('0001-00000007')).toBeInTheDocument();
    expect(screen.getByText('Autorizado por ARCA, sin guardar')).toBeInTheDocument();
    expect(screen.getByText('En curso, esperando a ARCA')).toBeInTheDocument();
    expect(screen.getByText('Sin número todavía')).toBeInTheDocument();
    expect(screen.getByText('conexión perdida')).toBeInTheDocument();

    apiClient.mockResolvedValueOnce({ id: 'a-1', outcome: 'authorized' }).mockResolvedValueOnce([]);
    await userEvent.setup().click(screen.getAllByRole('button', { name: 'Reintentar la conciliación' })[0]);
    await waitFor(() => expect(apiClient).toHaveBeenCalledWith('/invoices/emission-attempts/a-1/retry', { method: 'POST' }));
    expect(await screen.findByText('Se recuperó el comprobante y quedó guardado.')).toBeInTheDocument();
    expect(await screen.findByText('No hay emisiones sin resolver.')).toBeInTheDocument();
  });

  it('un reintento que todavía no se puede confirmar muestra el motivo y uno que falla, el error', async () => {
    apiClient.mockResolvedValueOnce([attempt()]);
    renderEs(<EmissionRecoverySection issuers={ISSUERS} />);
    const user = userEvent.setup();
    apiClient.mockResolvedValueOnce({ id: 'a-1', outcome: 'pending', reason: 'esperando el margen' }).mockResolvedValueOnce([attempt()]);
    await user.click(await screen.findByRole('button', { name: 'Reintentar la conciliación' }));
    expect(await screen.findByText('Todavía no se puede confirmar: esperando el margen')).toBeInTheDocument();

    apiClient.mockRejectedValueOnce(new ApiRequestError(404, 'ATTEMPT_NOT_FOUND', 'x'));
    await user.click(await screen.findByRole('button', { name: 'Reintentar la conciliación' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Esa emisión ya no existe');
  });

  it('CP-2563: cerrar un intento simulado y guardar uno autorizado sin su referencia piden motivo y confirmación, y mandan el motivo', async () => {
    apiClient.mockResolvedValueOnce([attempt({ id: 'sim', environment: 'simulado', status: 'EnCurso', numero: null }), attempt({ id: 'unsaved' })]);
    renderEs(<EmissionRecoverySection issuers={ISSUERS} />);
    const user = userEvent.setup();
    const close = await screen.findByRole('button', { name: 'Cerrar (simulado)' });
    const save = screen.getByRole('button', { name: 'Guardar sin la referencia' });
    expect(close).toBeDisabled(); // sin motivo
    expect(save).toBeDisabled();
    await user.type(screen.getByLabelText('Motivo (queda registrado)'), 'el cobro se borró');

    apiClient.mockResolvedValueOnce({ id: 'sim', closed: true }).mockResolvedValueOnce([attempt({ id: 'unsaved' })]);
    await user.click(close);
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Sí, cerrar' }));
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith('/invoices/emission-attempts/sim/close', { method: 'POST', body: JSON.stringify({ reason: 'el cobro se borró' }) }),
    );
    expect(await screen.findByText('Se cerró el intento simulado.')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Motivo (queda registrado)'), 'la liquidación se borró');
    apiClient.mockResolvedValueOnce({ id: 'unsaved', comprobanteId: 'c-1', lostReferences: {} }).mockResolvedValueOnce([]);
    await user.click(screen.getByRole('button', { name: 'Guardar sin la referencia' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Sí, guardar' }));
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith('/invoices/emission-attempts/unsaved/save-without-reference', {
        method: 'POST',
        body: JSON.stringify({ reason: 'la liquidación se borró' }),
      }),
    );
    expect(await screen.findByText('El comprobante se guardó sin la referencia perdida.')).toBeInTheDocument();
  });

  it('liberar un intento verificado en ARCA pide motivo y confirmación y manda el motivo al endpoint de liberación', async () => {
    apiClient.mockResolvedValueOnce([attempt({ id: 'stuck', status: 'EnCurso', cae: null }), attempt({ id: 'saved' })]);
    renderEs(<EmissionRecoverySection issuers={ISSUERS} />);
    const user = userEvent.setup();
    // Uno autorizado y sin guardar tiene un CAE real: no se ofrece liberarlo (solo reintentar o guardar sin la referencia).
    expect(await screen.findAllByRole('button', { name: 'Liberar (verificado en ARCA)' })).toHaveLength(1);
    const release = screen.getByRole('button', { name: 'Liberar (verificado en ARCA)' });
    expect(release).toBeDisabled();
    await user.type(screen.getByLabelText('Motivo (queda registrado)'), 'no existe en ARCA');
    apiClient.mockResolvedValueOnce({ released: 1 }).mockResolvedValueOnce([]);
    await user.click(release);
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Sí, liberar' }));
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith('/invoices/emission-attempts/stuck/release', { method: 'POST', body: JSON.stringify({ reason: 'no existe en ARCA' }) }),
    );
    expect(await screen.findByText('Se liberó el intento.')).toBeInTheDocument();
  });

  it('un error al cargar se muestra', async () => {
    apiClient.mockRejectedValueOnce(new ApiRequestError(500, 'INTERNAL', 'x'));
    renderEs(<EmissionRecoverySection issuers={ISSUERS} />);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });

  it('sincronizar la numeración pide confirmación explícita y manda confirm: true', async () => {
    apiClient.mockResolvedValueOnce([]);
    renderEs(<EmissionRecoverySection issuers={ISSUERS} />);
    const user = userEvent.setup();
    const button = await screen.findByRole('button', { name: 'Sincronizar' });
    expect(button).toBeDisabled();
    await user.selectOptions(screen.getByLabelText('Emisor'), 'iss-1');
    await user.clear(screen.getByLabelText('Punto de venta'));
    await user.type(screen.getByLabelText('Punto de venta'), '3');
    await user.selectOptions(screen.getByLabelText('Tipo de comprobante'), '1');

    await user.click(button);
    const dialog = await screen.findByRole('dialog', { name: 'Sincronizar la numeración' });
    expect(dialog).toHaveTextContent('punto de venta 3');
    expect(apiClient).toHaveBeenCalledTimes(1);

    apiClient.mockResolvedValueOnce({ recovered: 1, external: 2, remaining: 0, arcaLast: 9 }).mockResolvedValueOnce([]);
    await user.click(within(dialog).getByRole('button', { name: 'Sí, sincronizar' }));
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith('/invoices/numbering/sync', {
        method: 'POST',
        body: JSON.stringify({ issuerId: 'iss-1', ptoVta: 3, cbteTipo: 1, confirm: true }),
      }),
    );
    expect(await screen.findByText(/Recuperados: 1\. Registrados como externos: 2/)).toBeInTheDocument();
  });

  it('un error de la sincronización se muestra con su mensaje', async () => {
    apiClient.mockResolvedValueOnce([]);
    renderEs(<EmissionRecoverySection issuers={ISSUERS} />);
    const user = userEvent.setup();
    await user.selectOptions(await screen.findByLabelText('Emisor'), 'iss-1');
    await user.click(screen.getByRole('button', { name: 'Sincronizar' }));
    apiClient.mockRejectedValueOnce(new ApiRequestError(409, 'UNRESOLVED_ATTEMPTS', 'x', { params: { count: 3 } }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Sí, sincronizar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Hay 3 emisiones sin resolver');
  });
});
