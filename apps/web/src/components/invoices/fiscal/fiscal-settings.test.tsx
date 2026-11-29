// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '../../index-data/test-utils';

const { apiClient, auth, search } = vi.hoisted(() => ({
  apiClient: vi.fn(),
  auth: { role: 'Admin' as string },
  search: { value: '' },
}));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u-1', role: auth.role } }),
  useOptionalAuth: () => ({ user: { id: 'u-1', role: auth.role } }),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useSearchParams: () => new URLSearchParams(search.value),
}));

import { ApiRequestError } from '@/lib/api-client';
import { FiscalSettings } from './fiscal-settings';

const CERT = {
  id: 'cert-1',
  commonName: 'realfy-prueba',
  notBefore: '2026-01-01T00:00:00.000Z',
  notAfter: new Date(Date.now() + 200 * 86_400_000).toISOString(),
  isProduction: false,
  isActive: true,
  createdAt: '2026-01-01T00:00:00.000Z',
};
const ISSUER = {
  id: 'iss-1',
  cuit: '20123456786',
  businessName: 'Inmobiliaria Demo',
  fiscalCondition: 'ResponsableInscripto',
  delegationStatus: 'Active',
  isSelf: true,
  isActive: true,
  puntosDeVenta: [],
};

function mockApi(simulated = false) {
  apiClient.mockImplementation((path: string) => {
    if (path === '/invoices/certificate') return Promise.resolve(CERT);
    if (path === '/invoices/issuers') return Promise.resolve([ISSUER]);
    if (path === '/invoices/environment') return Promise.resolve({ simulated, hasCertificate: true, isProduction: false });
    if (path === '/invoices/libro-iva') return Promise.resolve([]);
    return Promise.reject(new Error(`inesperado ${path}`));
  });
}

const tabNames = () => screen.getAllByRole('tab').map((t) => t.textContent);
const paths = () => apiClient.mock.calls.map(([p]) => p);

beforeEach(() => {
  apiClient.mockReset();
  auth.role = 'Admin';
  search.value = '';
});

describe('CP-1933: FiscalSettings: cada rol ve solo lo que la API le deja usar', () => {
  it('el Admin ve el certificado, los emisores, los puntos de venta y el Libro IVA', async () => {
    mockApi();
    renderEs(<FiscalSettings />);
    expect(await screen.findByText('Certificado digital')).toBeInTheDocument();
    expect(tabNames()).toEqual(['Certificado', 'Emisores', 'Puntos de venta', 'Libro IVA', 'Emisiones sin resolver']);
    expect(paths()).toContain('/invoices/certificate');
  });

  it.each(['Gerente', 'Liquidaciones'])('%s no ve la pestaña del certificado ni la pide a la API', async (role) => {
    auth.role = role;
    mockApi();
    renderEs(<FiscalSettings />);
    expect(await screen.findByText('Emisores representados')).toBeInTheDocument();
    expect(tabNames()).toEqual(['Emisores', 'Puntos de venta', 'Libro IVA']);
    expect(paths()).not.toContain('/invoices/certificate');
    expect(paths()).toContain('/invoices/issuers');
  });

  it.each(['Ventas', 'Soporte', 'Lectura', 'Marketing'])('%s ve el aviso de falta de permiso y no se pide nada', async (role) => {
    auth.role = role;
    mockApi();
    renderEs(<FiscalSettings />);
    expect(await screen.findByRole('alert')).toHaveTextContent('No tenés permisos para acceder a esta sección');
    expect(apiClient).not.toHaveBeenCalled();
  });

  it('un error al leer los datos se muestra y se puede reintentar', async () => {
    let attempt = 0;
    apiClient.mockImplementation((path: string) => {
      if (path === '/invoices/issuers') {
        attempt += 1;
        return attempt === 1 ? Promise.reject(new ApiRequestError(500, 'INTERNAL_ERROR', 'caído')) : Promise.resolve([ISSUER]);
      }
      if (path === '/invoices/certificate') return Promise.resolve(CERT);
      return Promise.resolve({ simulated: false, hasCertificate: true, isProduction: false });
    });
    renderEs(<FiscalSettings />);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('Certificado digital')).toBeInTheDocument();
  });

  it('el aviso de modo simulado se ve en la pantalla fiscal', async () => {
    mockApi(true);
    renderEs(<FiscalSettings />);
    await screen.findByText('Certificado digital');
    expect(screen.getAllByRole('note').map((n) => n.textContent).join(' ')).toMatch(/modo simulado/);
  });

  it('el enlace del aviso del Libro IVA abre esa pestaña y destaca el período', async () => {
    search.value = 'tab=libroIva&period=2026-10';
    mockApi();
    renderEs(<FiscalSettings />);
    expect(await screen.findByText('Libro IVA Ventas')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Libro IVA' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByLabelText('Período')).toHaveValue('2026-10');
  });

  it('elegir un emisor lleva a sus puntos de venta y se cambia de pestaña', async () => {
    auth.role = 'Gerente';
    mockApi();
    renderEs(<FiscalSettings />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('row', { name: /Inmobiliaria Demo/ }));
    expect(await screen.findByText(/Inmobiliaria Demo — 20123456786/)).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Libro IVA' }));
    await waitFor(() => expect(paths()).toContain('/invoices/libro-iva'));
  });

  it('un certificado por vencer muestra la advertencia', async () => {
    apiClient.mockImplementation((path: string) => {
      if (path === '/invoices/certificate') return Promise.resolve({ ...CERT, notAfter: new Date(Date.now() + 10 * 86_400_000).toISOString() });
      if (path === '/invoices/issuers') return Promise.resolve([ISSUER]);
      return Promise.resolve({ simulated: false, hasCertificate: true, isProduction: false });
    });
    renderEs(<FiscalSettings />);
    expect(await screen.findByText(/Tu certificado vence en \d+ días/)).toBeInTheDocument();
  });
});
