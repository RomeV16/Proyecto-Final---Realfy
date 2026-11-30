// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '../../index-data/test-utils';

const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));

import { ApiRequestError } from '@/lib/api-client';
import type { ArcaIssuerDTO } from '@/lib/schemas/invoices';
import { IssuersSection } from './issuers-section';
import { PdvSection } from './pdv-section';

const ISSUER: ArcaIssuerDTO = {
  id: 'iss-1',
  cuit: '20000000001',
  businessName: 'Inmobiliaria Demo',
  fiscalCondition: 'ResponsableInscripto',
  delegationStatus: 'Active',
  isSelf: true,
  isActive: true,
  puntosDeVenta: [{ id: 'pdv-1', number: 1, nombre: 'Web Services', bloqueado: false }],
};

beforeEach(() => {
  apiClient.mockReset();
});

describe('CP-1920: IssuersSection: acciones sobre un emisor', () => {
  function setup() {
    const onRefresh = vi.fn();
    renderEs(<IssuersSection issuers={[ISSUER]} selectedIssuerId={null} onSelectIssuer={vi.fn()} onRefresh={onRefresh} />);
    return { onRefresh, user: userEvent.setup() };
  }
  const rowButton = (name: string) => within(screen.getAllByRole('row')[1]).getByRole('button', { name });

  it('dar de baja pide confirmación, llama a DELETE del emisor y refresca', async () => {
    apiClient.mockResolvedValue({});
    const { onRefresh, user } = setup();
    await user.click(rowButton('Dar de baja'));
    expect(await screen.findByRole('dialog', { name: 'Dar de baja el emisor' })).toHaveTextContent('Inmobiliaria Demo (CUIT 20000000001)');
    expect(apiClient).not.toHaveBeenCalled();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Dar de baja' }));
    await waitFor(() => expect(onRefresh).toHaveBeenCalled());
    expect(apiClient).toHaveBeenCalledWith('/invoices/issuers/iss-1', { method: 'DELETE' });
    expect(await screen.findByRole('status')).toHaveTextContent('El emisor se dio de baja.');
  });

  it('nunca llama a una ruta de baja que la API no tiene', async () => {
    apiClient.mockResolvedValue({});
    const { user } = setup();
    await user.click(rowButton('Dar de baja'));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Dar de baja' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalled());
    expect(apiClient.mock.calls.map(([path]) => path).join(' ')).not.toContain('deactivate');
  });

  it('si el emisor ya emitió comprobantes muestra el motivo y no refresca', async () => {
    apiClient.mockRejectedValue(new ApiRequestError(400, 'ISSUER_HAS_COMPROBANTES', 'x', { params: { count: 2 } }));
    const { onRefresh, user } = setup();
    await user.click(rowButton('Dar de baja'));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Dar de baja' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('ya emitió 2 comprobantes');
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('cancelar la confirmación no llama a la API', async () => {
    const { user } = setup();
    await user.click(rowButton('Dar de baja'));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(apiClient).not.toHaveBeenCalled();
  });

  it('CP-1924: verificar la delegación avisa si salió bien y muestra el error si ARCA no la confirma', async () => {
    apiClient.mockResolvedValueOnce({ ok: true });
    const { onRefresh, user } = setup();
    await user.click(rowButton('Verificar delegación'));
    expect(await screen.findByRole('status')).toHaveTextContent('La delegación quedó verificada.');
    expect(apiClient).toHaveBeenCalledWith('/invoices/issuers/iss-1/verify-delegation', { method: 'POST' });
    expect(onRefresh).toHaveBeenCalledTimes(1);

    apiClient.mockResolvedValueOnce({ ok: false, error: 'COE no delega' });
    await user.click(rowButton('Verificar delegación'));
    expect(await screen.findByRole('alert')).toHaveTextContent('COE no delega');
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('CP-1924: sincronizar puntos de venta muestra el error de ARCA en lugar de tragárselo', async () => {
    apiClient.mockRejectedValue(new ApiRequestError(502, 'ARCA_DOWN', 'ARCA no responde'));
    const { onRefresh, user } = setup();
    await user.click(rowButton('Sincronizar PdV'));
    expect(await screen.findByRole('alert')).toHaveTextContent('ARCA no responde');
    expect(onRefresh).not.toHaveBeenCalled();
  });
});

describe('CP-1925: PdvSection: baja de un punto de venta y errores', () => {
  function setup() {
    const onRefresh = vi.fn();
    renderEs(<PdvSection issuer={ISSUER} onRefresh={onRefresh} />);
    return { onRefresh, user: userEvent.setup() };
  }

  it('dar de baja pide confirmación, llama a DELETE del punto de venta y refresca', async () => {
    apiClient.mockResolvedValue({});
    const { onRefresh, user } = setup();
    await user.click(screen.getByRole('button', { name: 'Dar de baja' }));
    expect(await screen.findByRole('dialog', { name: 'Dar de baja el punto de venta' })).toHaveTextContent('0001');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Dar de baja' }));
    await waitFor(() => expect(onRefresh).toHaveBeenCalled());
    expect(apiClient).toHaveBeenCalledWith('/invoices/pdv/pdv-1', { method: 'DELETE' });
  });

  it('si la baja falla muestra el error', async () => {
    apiClient.mockRejectedValue(new ApiRequestError(404, 'PDV_NOT_FOUND', 'x'));
    const { onRefresh, user } = setup();
    await user.click(screen.getByRole('button', { name: 'Dar de baja' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Dar de baja' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No se encontró el punto de venta');
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('sincronizar desde ARCA avisa si salió bien y muestra el error si falla', async () => {
    apiClient.mockResolvedValueOnce([]);
    const { onRefresh, user } = setup();
    await user.click(screen.getByRole('button', { name: 'Sincronizar desde ARCA' }));
    expect(await screen.findByRole('status')).toHaveTextContent('sincronizados correctamente');
    expect(onRefresh).toHaveBeenCalledTimes(1);

    apiClient.mockRejectedValueOnce(new ApiRequestError(502, 'ARCA_DOWN', 'ARCA no responde'));
    await user.click(screen.getByRole('button', { name: 'Sincronizar desde ARCA' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('ARCA no responde');
  });

  it('un número de punto de venta inválido se avisa dentro del diálogo', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: 'Agregar manualmente' }));
    await user.type(screen.getByLabelText(/^Número/), '0');
    // el navegador ya frena el 0 (mínimo 1): se envía el formulario directo para probar la validación propia
    fireEvent.submit(screen.getByRole('dialog').querySelector('form')!);
    expect(await screen.findByText('Ingresá un número de punto de venta válido')).toBeInTheDocument();
    expect(apiClient).not.toHaveBeenCalled();
  });
});
