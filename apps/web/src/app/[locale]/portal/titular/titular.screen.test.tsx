// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEsWithQuery } from '@/components/index-data/test-utils';
import { formatShare } from '@/components/portal/portal-owner-data';

const { portalApiClient, downloadFile, toastError } = vi.hoisted(() => ({
  portalApiClient: vi.fn(),
  downloadFile: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('@/lib/portal-api-client', () => ({ portalApiClient: (...a: unknown[]) => portalApiClient(...a) }));
vi.mock('@/lib/download', () => ({ downloadFile: (...a: unknown[]) => downloadFile(...a) }));
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: (...a: unknown[]) => toastError(...a), info: vi.fn() } }));
vi.mock('@/lib/portal-auth-context', () => ({ usePortalAuth: () => ({ person: { id: 'p', firstName: 'Vera', lastName: 'Titular' } }) }));
vi.mock('@/i18n/navigation', () => ({
  usePathname: () => '/portal/titular',
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import OwnerHomePage from './page';
import OwnerPropertiesPage from './propiedades/page';
import OwnerContractsPage from './contratos/page';
import OwnerLedgerPage from './cuenta-corriente/page';
import OwnerStatementsPage from './estados-de-cuenta/page';
import OwnerRenditionsPage from './rendiciones/page';

const nb = (s: string | null) => (s ?? '').replace(/[\u00a0\u202f]/g, ' ');
const property = { id: 'pr-1', title: 'Depto Palermo', label: 'Depto Palermo', type: 'Departamento', street: 'Calle Falsa', number: '123', city: 'CABA' };

/** Responde cada ruta del portal del titular con su cuerpo; lo que no está en el mapa falla. */
function routes(map: Record<string, unknown>) {
  portalApiClient.mockImplementation(async (path: string) => {
    const key = Object.keys(map).find((k) => path.startsWith(`/portal/titular${k}`));
    if (!key) throw new Error(`sin ruta ${path}`);
    const value = map[key];
    if (value instanceof Error) throw value;
    return value;
  });
}

const page = (items: unknown[], total = items.length) => ({ items, total, page: 1, limit: 20, totalPages: 1 });

describe('Portal de titulares (pantallas)', () => {
  beforeEach(() => {
    portalApiClient.mockReset();
    downloadFile.mockReset();
    downloadFile.mockResolvedValue(undefined);
    toastError.mockReset();
  });

  it('CP-4613 — formatShare muestra el porcentaje sin ceros de más y calla si no hay', () => {
    expect(formatShare('60')).toBe('60');
    expect(formatShare('33.3300')).toBe('33.33');
    expect(formatShare('12.5000')).toBe('12.5');
    expect(formatShare(null)).toBeNull();
    expect(formatShare('')).toBeNull();
    expect(formatShare('abc')).toBeNull();
  });

  it('CP-4614 — el resumen cuenta propiedades y contratos y da el saldo al último estado', async () => {
    routes({
      '/propiedades': { items: [{ id: 'o-1', property, sharePct: '100', title: null, shared: false }] },
      '/contratos': { items: [] },
      '/cuenta-corriente': { currency: 'ARS', currencies: ['ARS'], cutoff: '2026-04-30', lastStatement: { id: 's-1', period: '2026-04-01T00:00:00.000Z' }, closing: '115000.00', items: [], total: 0, page: 1, limit: 25, totalPages: 1 },
    });
    renderEsWithQuery(<OwnerHomePage />);
    expect(await screen.findByText('Hola, Vera')).toBeInTheDocument();
    await waitFor(() => expect(nb(document.body.textContent)).toContain('$ 115.000'));
    expect(document.body.textContent).toContain('Estado de Abril de 2026');
  });

  it('CP-4614 — sin estado emitido el resumen no inventa un saldo', async () => {
    routes({
      '/propiedades': { items: [] },
      '/contratos': { items: [] },
      '/cuenta-corriente': { currency: 'ARS', currencies: ['ARS'], cutoff: null, lastStatement: null, closing: '0.00', items: [], total: 0, page: 1, limit: 25, totalPages: 1 },
    });
    renderEsWithQuery(<OwnerHomePage />);
    expect(await screen.findByText('Todavía no hay un estado de cuenta emitido')).toBeInTheDocument();
  });

  it('CP-4614 — si la API falla el resumen lo avisa', async () => {
    routes({ '/propiedades': new Error('caída'), '/contratos': { items: [] }, '/cuenta-corriente': new Error('caída') });
    renderEsWithQuery(<OwnerHomePage />);
    await waitFor(() => expect(document.body.textContent).toContain('Ocurrió un error. Intentá nuevamente.'));
  });

  it('CP-4615 — las propiedades dicen la parte propia de la compartida y no nombran a nadie más', async () => {
    routes({
      '/propiedades': {
        items: [
          { id: 'o-1', property, sharePct: '60', title: 'Escritura', shared: true },
          { id: 'o-2', property: { ...property, id: 'pr-2', label: 'Local Centro', street: null, number: null }, sharePct: '100', title: null, shared: false },
          { id: 'o-3', property: { ...property, id: 'pr-3', label: 'Cochera' }, sharePct: null, title: null, shared: true },
        ],
      },
    });
    renderEsWithQuery(<OwnerPropertiesPage />);
    expect(await screen.findByText('Compartida (tu parte: 60 %)')).toBeInTheDocument();
    expect(screen.getByText('Titular único')).toBeInTheDocument();
    expect(screen.getByText('Compartida')).toBeInTheDocument();
    expect(screen.getByText('Escritura')).toBeInTheDocument();
  });

  it('CP-4615 — sin propiedades muestra el estado vacío, y si la API falla lo avisa', async () => {
    routes({ '/propiedades': { items: [] } });
    const { unmount } = renderEsWithQuery(<OwnerPropertiesPage />);
    expect(await screen.findByText('Todavía no tenés propiedades')).toBeInTheDocument();
    unmount();
    routes({ '/propiedades': new Error('caída') });
    renderEsWithQuery(<OwnerPropertiesPage />);
    await waitFor(() => expect(document.body.textContent).toContain('Ocurrió un error. Intentá nuevamente.'));
  });

  it('CP-4616 — los contratos muestran alquiler, ajuste, porcentaje de cobro e inquilino por nombre', async () => {
    routes({
      '/contratos': {
        items: [
          {
            id: 'c-1', status: 'Activo', property, startDate: '2026-01-01T00:00:00.000Z', endDate: '2028-01-01T00:00:00.000Z', rentAmount: '150000.00', rentCurrency: 'ARS',
            adjustmentType: 'IPC', adjustmentPeriod: 'Trimestral', nextAdjustmentDate: '2026-07-01T00:00:00.000Z', payoutPct: '60',
            tenants: [{ firstName: 'Ines', lastName: 'Inquilina' }],
          },
          {
            id: 'c-2', status: 'Activo', property: { ...property, id: 'pr-2', label: 'Local' }, startDate: '2026-01-01T00:00:00.000Z', endDate: '2028-01-01T00:00:00.000Z', rentAmount: '90000.00', rentCurrency: 'ARS',
            adjustmentType: 'ICL', adjustmentPeriod: 'Semestral', nextAdjustmentDate: null, payoutPct: '', tenants: [],
          },
        ],
      },
    });
    renderEsWithQuery(<OwnerContractsPage />);
    expect(await screen.findByText('Inquilino: Ines Inquilina')).toBeInTheDocument();
    const text = nb(document.body.textContent);
    expect(text).toContain('Ajuste IPC, Trimestral');
    expect(text).toContain('próximo ajuste el');
    expect(text).toContain('Tu porcentaje de cobro: 60 %');
    expect(text).toContain('$ 150.000');
    expect(text).toContain('Ajuste ICL, Semestral');
  });

  it('CP-4616 — sin contratos en curso lo dice', async () => {
    routes({ '/contratos': { items: [] } });
    renderEsWithQuery(<OwnerContractsPage />);
    expect(await screen.findByText('No hay contratos en curso')).toBeInTheDocument();
  });

  const entry = (id: string, over: Record<string, unknown> = {}) => ({
    id, date: '2026-03-05T00:00:00.000Z', period: '2026-03-01T00:00:00.000Z', type: 'Alquiler', amount: '60000.00', balance: '60000.00',
    description: 'Alquiler marzo', property: 'Depto Palermo', statement: null, ...over,
  });
  const ledger = (over: Record<string, unknown> = {}) => ({
    currency: 'ARS', currencies: ['ARS'], cutoff: '2026-04-30', lastStatement: { id: 's-1', period: '2026-04-01T00:00:00.000Z' }, closing: '115000.00',
    items: [entry('e-1'), entry('e-2', { type: 'Compensacion', amount: '-5000.00', balance: '55000.00', description: 'Compensación entre titulares' })],
    afterLastStatement: { total: 0, items: [] },
    total: 2, page: 1, limit: 25, totalPages: 1, ...over,
  });

  it('CP-4617 — la cuenta corriente dice hasta qué cierre llega, el saldo y cada movimiento', async () => {
    routes({ '/cuenta-corriente': ledger() });
    renderEsWithQuery(<OwnerLedgerPage />);
    expect(await screen.findByText('Saldo al cierre')).toBeInTheDocument();
    const text = nb(document.body.textContent);
    expect(text).toContain('Movimientos hasta el cierre del');
    expect(text).toContain('$ 115.000');
    expect(await screen.findByText('Compensación entre titulares')).toBeInTheDocument();
  });

  it('CP-4621 — lo asentado después del último estado va aparte, con su aviso', async () => {
    routes({ '/cuenta-corriente': ledger({ afterLastStatement: { total: 1, items: [entry('e-9', { description: 'Cobro tardío', amount: '1000.00', balance: '116000.00' })] } }) });
    renderEsWithQuery(<OwnerLedgerPage />);
    expect(await screen.findByText('Después del último estado de cuenta')).toBeInTheDocument();
    expect(screen.getAllByText('Cobro tardío').length).toBeGreaterThan(0);
  });

  it('CP-4617 — sin estado emitido la cuenta corriente está vacía y no muestra saldo', async () => {
    routes({ '/cuenta-corriente': ledger({ items: [], total: 0, cutoff: null, lastStatement: null, closing: '0.00' }) });
    renderEsWithQuery(<OwnerLedgerPage />);
    expect(await screen.findByText('Todavía no hay movimientos para mostrar')).toBeInTheDocument();
    expect(screen.queryByText('Saldo al cierre')).toBeNull();
  });

  it('CP-4618 — con dos monedas deja elegir y pide la elegida; con varias páginas pagina', async () => {
    portalApiClient.mockImplementation(async (path: string) =>
      ledger({ currencies: ['ARS', 'USD'], totalPages: 2, total: 40, page: Number(new URL(`http://x${path}`).searchParams.get('page')) }),
    );
    const user = userEvent.setup();
    renderEsWithQuery(<OwnerLedgerPage />);
    await screen.findByText('Saldo al cierre');
    await user.click(screen.getByRole('button', { name: 'USD' }));
    await waitFor(() => expect(portalApiClient).toHaveBeenCalledWith(expect.stringContaining('currency=USD')));
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    await waitFor(() => expect(portalApiClient).toHaveBeenCalledWith(expect.stringContaining('page=2')));
    expect(await screen.findByText('Página 2 de 2')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Anterior' }));
    await waitFor(() => expect(screen.getByText('Página 1 de 2')).toBeInTheDocument());
  });

  it('CP-4618 — si la cuenta corriente falla lo avisa', async () => {
    routes({ '/cuenta-corriente': new Error('caída') });
    renderEsWithQuery(<OwnerLedgerPage />);
    await waitFor(() => expect(document.body.textContent).toContain('Ocurrió un error. Intentá nuevamente.'));
  });

  const statement = { id: 's-1', period: '2026-04-01T00:00:00.000Z', currency: 'ARS', status: 'Enviado', opening: '0.00', credits: '115000.00', debits: '0.00', payouts: '0.00', closing: '115000.00', issuedAt: null, sentAt: null };

  it('CP-4619 — los estados de cuenta se descargan por la ruta del portal y avisan si falla', async () => {
    routes({ '/estados-de-cuenta': page([statement]) });
    const user = userEvent.setup();
    renderEsWithQuery(<OwnerStatementsPage />);
    await user.click(await screen.findByRole('button', { name: /PDF/ }));
    expect(downloadFile).toHaveBeenCalledWith('/portal/titular/estados-de-cuenta/s-1/pdf', 'estado-de-cuenta-s-1.pdf', { portal: true, preferServerName: true });
    downloadFile.mockRejectedValueOnce(new Error('x'));
    await user.click(screen.getByRole('button', { name: /PDF/ }));
    await waitFor(() => expect(toastError).toHaveBeenCalled());
  });

  it('CP-4619 — pide más estados cuando hay más de los que se ven, y sin ninguno muestra el vacío', async () => {
    routes({ '/estados-de-cuenta': page([statement], 40) });
    const user = userEvent.setup();
    const { unmount } = renderEsWithQuery(<OwnerStatementsPage />);
    await user.click(await screen.findByRole('button', { name: 'Ver más' }));
    await waitFor(() => expect(portalApiClient).toHaveBeenCalledWith(expect.stringContaining('limit=40')));
    unmount();
    routes({ '/estados-de-cuenta': page([]) });
    renderEsWithQuery(<OwnerStatementsPage />);
    expect(await screen.findByText('Todavía no tenés estados de cuenta')).toBeInTheDocument();
  });

  it('CP-4619 — si los estados fallan lo avisa', async () => {
    routes({ '/estados-de-cuenta': new Error('caída') });
    renderEsWithQuery(<OwnerStatementsPage />);
    await waitFor(() => expect(document.body.textContent).toContain('Ocurrió un error. Intentá nuevamente.'));
  });

  const rendition = { id: 'r-1', period: '2025-12-01T00:00:00.000Z', currency: 'ARS', status: 'Depositada', rentCollected: '100.00', commissionAmount: '5.00', adminFeeAmount: '0.00', deductionTotal: '5.00', netDeposit: '95.00', sentAt: null, depositedAt: null, property };

  it('CP-4620 — las rendiciones muestran el neto y se descargan por la ruta del portal', async () => {
    routes({ '/rendiciones': page([rendition, { ...rendition, id: 'r-2', property: null }], 40) });
    const user = userEvent.setup();
    renderEsWithQuery(<OwnerRenditionsPage />);
    expect(await screen.findByText('Depto Palermo')).toBeInTheDocument();
    expect(nb(document.body.textContent)).toContain('$ 95');
    await user.click(screen.getAllByRole('button', { name: /PDF/ })[0]);
    expect(downloadFile).toHaveBeenCalledWith('/portal/titular/rendiciones/r-1/pdf', 'rendicion-r-1.pdf', { portal: true });
    downloadFile.mockRejectedValueOnce(new Error('x'));
    await user.click(screen.getAllByRole('button', { name: /PDF/ })[0]);
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    await user.click(screen.getByRole('button', { name: 'Ver más' }));
    await waitFor(() => expect(portalApiClient).toHaveBeenCalledWith(expect.stringContaining('limit=40')));
  });

  it('CP-4620 — sin rendiciones muestra el vacío, y si fallan lo avisa', async () => {
    routes({ '/rendiciones': page([]) });
    const { unmount } = renderEsWithQuery(<OwnerRenditionsPage />);
    expect(await screen.findByText('No tenés rendiciones anteriores')).toBeInTheDocument();
    unmount();
    routes({ '/rendiciones': new Error('caída') });
    renderEsWithQuery(<OwnerRenditionsPage />);
    await waitFor(() => expect(document.body.textContent).toContain('Ocurrió un error. Intentá nuevamente.'));
  });
});
