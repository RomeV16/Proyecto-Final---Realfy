// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import es from '@/i18n/messages/es.json';

const { apiClient, auth, downloadFile, toastError } = vi.hoisted(() => ({
  apiClient: vi.fn(),
  auth: { role: 'Admin' },
  downloadFile: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u1', role: auth.role, firstName: 'Ana', lastName: 'Prueba' } }),
  useOptionalAuth: () => ({ user: { id: 'u1', role: auth.role, firstName: 'Ana', lastName: 'Prueba' } }),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/es/liquidaciones',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/toast', () => ({
  toast: { success: vi.fn(), error: (...a: unknown[]) => toastError(...a), info: vi.fn() },
}));
vi.mock('@/lib/download', () => ({
  downloadFile: (...a: unknown[]) => downloadFile(...a),
}));

import { ApiRequestError } from '@/lib/api-client';
import { ConfirmProvider } from '@/components/ui/confirm-dialog';
import { LiquidacionList } from './liquidacion-list';

const nb = (s: string | null) => (s ?? '').replaceAll(' ', ' ');

function item(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    status: 'Enviada',
    period: '2026-11-01T00:00:00.000Z',
    dueDate: '2026-11-10T12:00:00.000Z',
    total: '100000',
    contract: { id: 'c-1', property: { id: 'p-1', title: 'Depto de prueba', street: 'Calle Falsa 123', city: 'Ciudad Ejemplo' } },
    _count: { payments: 0 },
    ...overrides,
  };
}

function page(items: unknown[], extra: Record<string, unknown> = {}) {
  return { items, total: items.length, page: 1, limit: 12, totalPages: 1, ...extra };
}

const QUEUED = { jobId: 'j1', status: 'Pendiente', total: null, processed: 0, progress: null, result: null, error: null };

/** `onWrite` es el resultado de la generación (o de otra escritura); `enqueue`, la respuesta de pedirla. */
function mockList(
  getPage: (path: string) => unknown,
  onWrite: () => Promise<unknown> = () => Promise.resolve({}),
  enqueue: () => Promise<unknown> = () => Promise.resolve(QUEUED),
) {
  apiClient.mockImplementation((path: string, init?: { method?: string }) => {
    // Generar el mes encola una tarea y la pantalla consulta su resultado.
    if (init?.method && path === '/liquidaciones/generate') return enqueue();
    if (path === '/liquidaciones/generate/j1') {
      return onWrite().then((result) => ({ jobId: 'j1', status: 'Terminada', total: 1, processed: 1, progress: 100, result, error: null }));
    }
    if (init?.method) return onWrite();
    return Promise.resolve(getPage(path));
  });
}

function wrap() {
  return (
    <NextIntlClientProvider locale="es" messages={es}>
      <ConfirmProvider>
        <LiquidacionList />
      </ConfirmProvider>
    </NextIntlClientProvider>
  );
}

async function mount() {
  render(wrap());
  await screen.findByRole('heading', { level: 1, name: 'Liquidaciones' });
  return userEvent.setup();
}

/** La opción de un filtro de selección múltiple. */
const chip = (group: string, name: string) => within(screen.getByRole('group', { name: group })).getByRole('button', { name });

describe('LiquidacionList', () => {
  beforeEach(() => {
    apiClient.mockReset();
    downloadFile.mockReset();
    downloadFile.mockResolvedValue(undefined);
    toastError.mockReset();
    auth.role = 'Admin';
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('muestra filas con importe, período, vencimiento y enlaces con locale', async () => {
    mockList(() =>
      page([
        item('l-1', { _count: { payments: 2 } }),
        item('l-2', { status: 'Vencida' }),
        item('l-3', { status: 'Borrador', month: 12, year: 2026, period: undefined, dueDate: undefined, contract: undefined }),
        item('l-4', { status: 'Pagada', total: undefined, subtotal: '5000' }),
        item('l-5', { status: 'Anulada' }),
      ]),
    );
    await mount();
    await screen.findByText('Diciembre 2026');
    const text = nb(document.body.textContent);
    expect(text).toContain('$ 100.000,00');
    expect(text).toContain('$ 5.000,00');
    expect(text).toContain('Noviembre 2026');
    expect(text).toContain('10/11/2026');
    expect(text).toMatch(/Venció hace \d+ días/);
    expect(text).toContain('Sin propiedad asociada');
    expect(text).toContain('Calle Falsa 123');
    expect(text).toContain('Falta aprobar');
    const hrefs = screen.getAllByRole('link').map((a) => a.getAttribute('href'));
    expect(hrefs).toContain('/es/liquidaciones/l-1');
    for (const h of hrefs) expect(h).toMatch(/^\/es\//);
    // la anulada no ofrece PDF
    expect(screen.getAllByRole('button', { name: 'PDF' })).toHaveLength(4);
  });

  it('descarga el PDF con la ruta esperada y avisa si falla', async () => {
    mockList(() => page([item('l-1')]));
    const user = await mount();
    await user.click(await screen.findByRole('button', { name: 'PDF' }));
    expect(downloadFile).toHaveBeenCalledWith('/liquidaciones/l-1/pdf', 'liquidacion-l-1.pdf');

    downloadFile.mockRejectedValueOnce(new Error('x'));
    await user.click(screen.getByRole('button', { name: 'PDF' }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(expect.stringContaining('No se pudo descargar')));
  });

  it.each(['Admin', 'Gerente'])('%s ve generar mes y la selección masiva', async (role) => {
    auth.role = role;
    mockList(() => page([item('l-1'), item('l-2')]));
    await mount();
    expect(screen.getByRole('button', { name: 'Generar mes' })).toBeInTheDocument();
    expect(await screen.findByText('Seleccionar todas')).toBeInTheDocument();
  });

  it('Liquidaciones ve generar mes, como permite la API, pero no la selección masiva', async () => {
    auth.role = 'Liquidaciones';
    mockList(() => page([item('l-1')]));
    await mount();
    await screen.findByText('Depto de prueba');
    expect(screen.getByRole('button', { name: 'Generar mes' })).toBeInTheDocument();
    expect(screen.queryByText('Seleccionar todas')).not.toBeInTheDocument();
  });

  it.each(['Ventas', 'Lectura', 'Soporte'])('%s no ve generar ni selección masiva', async (role) => {
    auth.role = role;
    mockList(() => page([item('l-1')]));
    await mount();
    await screen.findByText('Depto de prueba');
    expect(screen.queryByRole('button', { name: 'Generar mes' })).not.toBeInTheDocument();
    expect(screen.queryByText('Seleccionar todas')).not.toBeInTheDocument();
  });

  it('vacío sin filtros ofrece generar solo a quien puede', async () => {
    mockList(() => page([]));
    await mount();
    expect(await screen.findByText('No hay liquidaciones')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Generar mes/ }).length).toBeGreaterThan(1);
  });

  it('vacío para un rol sin permiso no ofrece generar', async () => {
    auth.role = 'Ventas';
    mockList(() => page([]));
    await mount();
    expect(await screen.findByText('No hay liquidaciones')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Generar mes/ })).not.toBeInTheDocument();
  });

  it('si la API falla lo avisa y permite reintentar', async () => {
    apiClient.mockRejectedValue(new ApiRequestError(500, 'BOOM', 'caída de prueba'));
    const user = await mount();
    expect(await screen.findByText('No pudimos cargar las liquidaciones')).toBeInTheDocument();
    expect(screen.queryByText('No hay liquidaciones')).not.toBeInTheDocument();
    mockList(() => page([item('l-1')]));
    await user.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('Noviembre 2026')).toBeInTheDocument();
  });

  it('el inquilino viene en cada fila: no se piden los contratos', async () => {
    mockList(() =>
      page([item('l-1', { tenantName: 'Iris Muestra' }), item('l-2', { tenantName: 'Abel Muestra', contract: { id: 'c-2', property: { id: 'p-2', title: 'Casa de prueba' } } })]),
    );
    await mount();
    expect(await screen.findByText(/Iris Muestra/)).toBeInTheDocument();
    expect(await screen.findByText(/Abel Muestra/)).toBeInTheDocument();
    expect(apiClient.mock.calls.filter(([path]) => String(path).startsWith('/contracts'))).toHaveLength(0);
  });

  it('agrupa por mes con los totales emitido, cobrado, pendiente y vencido', async () => {
    mockList(() =>
        page([
            item('l-1', { status: 'Pagada', total: '100', paidAt: '2026-11-05T15:00:00.000Z', tenantName: 'Iris Muestra' }),
            item('l-2', { status: 'Vencida', total: '40' }),
            item('l-3', { status: 'Borrador', total: '60' }),
            item('l-4', { status: 'Anulada', total: '999' }),
            item('l-5', { status: 'Pagada', total: '10', currency: 'USD' }),
            item('l-6', { status: 'Pagada', total: '70', period: '2026-10-01T00:00:00.000Z' }),
            item('l-7', { status: 'Enviada', total: '5', period: undefined }),
          ]),
    );
    const user = await mount();
    const november = await screen.findByRole('region', { name: 'Noviembre 2026' });
    const text = nb(november.textContent);
    expect(text).toContain('5 liquidaciones');
    expect(text).toMatch(/Emitido\$ 200,00/);
    expect(text).toMatch(/Cobrado\$ 100,00/);
    expect(text).toMatch(/Pendiente\$ 60,00/);
    expect(text).toMatch(/Vencido\$ 40,00/);
    expect(text).toContain('US$ 10,00');
    expect(within(november).getByRole('img', { name: /Cobrado \$\s100,00 de \$\s200,00/ })).toBeInTheDocument();
    expect(await within(november).findAllByText(/Iris Muestra/)).not.toHaveLength(0);
    const titles = screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'));
    expect(titles).toEqual(['Noviembre 2026', 'Octubre 2026', 'Sin período']);
    // primero lo que hay que atender: vencida, sin aprobar, y al final pagadas y anulada
    const rows = within(november).getAllByRole('listitem').map((li) => nb(li.textContent));
    expect(rows[0]).toContain('Vencida');
    expect(rows[1]).toContain('Falta aprobar');
    expect(rows.at(-1)).toContain('Anulada');

    await user.click(screen.getByRole('button', { name: /1 vencida/ }));
    await waitFor(() => expect(apiClient).toHaveBeenCalledWith(expect.stringContaining('status=Vencida')));
    await user.click(screen.getByRole('button', { name: 'Limpiar filtros' }));
    await user.click(await screen.findByRole('button', { name: /1 sin aprobar/ }));
    await waitFor(() => expect(apiClient).toHaveBeenCalledWith(expect.stringContaining('status=Borrador')));
  });

  it('selecciona una fila suelta y la deselecciona', async () => {
    mockList(() => page([item('l-1'), item('l-2')]));
    const user = await mount();
    const boxes = await screen.findAllByLabelText('Seleccionar Depto de prueba');
    await user.click(boxes[0]!);
    expect(screen.getAllByText('1 seleccionadas').length).toBeGreaterThan(0);
    await user.click(boxes[0]!);
    expect(screen.queryByRole('button', { name: /^Aprobar/ })).not.toBeInTheDocument();
    await user.click(screen.getByLabelText('Seleccionar todas'));
    await user.click(screen.getByLabelText('Seleccionar todas'));
    expect(screen.queryByRole('button', { name: 'Aprobar seleccionadas' })).not.toBeInTheDocument();
  });

  it('filtra por estado, mes y año y permite limpiar', async () => {
    mockList(() => page([item('l-1')]));
    const user = await mount();
    await screen.findByText('Noviembre 2026');
    await user.click(chip('Estado', 'Pagada'));
    await waitFor(() => expect(apiClient).toHaveBeenCalledWith(expect.stringContaining('status=Pagada')));
    await user.selectOptions(screen.getByLabelText('Mes'), '11');
    await waitFor(() => expect(apiClient).toHaveBeenCalledWith(expect.stringContaining('month=11')));
    const year = String(new Date().getFullYear());
    await user.selectOptions(screen.getByLabelText('Año'), year);
    await waitFor(() => expect(apiClient).toHaveBeenCalledWith(expect.stringContaining(`year=${year}`)));
    await user.click(screen.getByRole('button', { name: 'Limpiar filtros' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Limpiar filtros' })).not.toBeInTheDocument());
  });

  it('CP-2057 — una respuesta sin filtro que llega tarde no pisa a la filtrada', async () => {
    let releaseSlow: (value: unknown) => void = () => {};
    const slow = new Promise((resolve) => {
      releaseSlow = resolve;
    });
    apiClient.mockImplementation((path: string) => {
      if (path.startsWith('/liquidaciones?')) {
        if (path.includes('status=Pagada')) {
          return Promise.resolve(
            page([item('l-fast', { status: 'Pagada', contract: { id: 'c-1', property: { id: 'p-2', title: 'Depto Filtrado' } } })]),
          );
        }
        return slow;
      }
      return Promise.resolve({ items: [], totalPages: 1 });
    });
    render(wrap());
    await screen.findByRole('heading', { level: 1, name: 'Liquidaciones' });
    const user = userEvent.setup();
    await user.click(chip('Estado', 'Pagada'));
    await screen.findByText('Depto Filtrado');

    releaseSlow(page([item('l-slow', { contract: { id: 'c-1', property: { id: 'p-1', title: 'Depto Sin Filtro' } } })]));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByText('Depto Filtrado')).toBeInTheDocument();
    expect(screen.queryByText('Depto Sin Filtro')).not.toBeInTheDocument();
  });

  it('con filtros y sin resultados muestra el vacío filtrado', async () => {
    mockList((path) => (path.includes('status=Anulada') ? page([]) : page([item('l-1')])));
    const user = await mount();
    await screen.findByText('Noviembre 2026');
    await user.click(chip('Estado', 'Anulada'));
    expect(await screen.findByText('Sin resultados')).toBeInTheDocument();
    expect(screen.getByText('No se encontraron liquidaciones con los filtros aplicados')).toBeInTheDocument();
    const buttons = screen.getAllByRole('button', { name: 'Limpiar filtros' });
    await user.click(buttons.at(-1)!);
    expect(await screen.findByText('Noviembre 2026')).toBeInTheDocument();
  });

  it('pagina hacia adelante y atrás', async () => {
    mockList((path) =>
      page([item('l-1')], { total: 230, totalPages: 3, page: path.includes('page=2') ? 2 : 1 }),
    );
    const user = await mount();
    expect(await screen.findByText('Mostrando 1-100 de 230')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Anterior' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    expect(await screen.findByText('Mostrando 101-200 de 230')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Anterior' }));
    expect(await screen.findByText('Mostrando 1-100 de 230')).toBeInTheDocument();
  });

  it('genera liquidaciones del mes', async () => {
    mockList(() => page([item('l-1')]), () => Promise.resolve({ created: 4, skipped: 0 }));
    const user = await mount();
    await user.click(screen.getByRole('button', { name: 'Generar mes' }));
    expect(screen.getByText('Generar liquidaciones del mes')).toBeInTheDocument();
    await user.selectOptions(screen.getAllByRole('combobox').at(-2)!, '3');
    await user.click(screen.getByRole('button', { name: 'Generar' }));
    expect(await screen.findByText('4 liquidaciones generadas')).toBeInTheDocument();
    expect(apiClient).toHaveBeenCalledWith('/liquidaciones/generate', {
      method: 'POST',
      body: JSON.stringify({ month: 3, year: new Date().getFullYear() }),
    });
    expect(screen.queryByText('Generar liquidaciones del mes')).not.toBeInTheDocument();
  });

  it('informa los contratos fuera del período del contrato al generar', async () => {
    mockList(() => page([item('l-1')]), () => Promise.resolve({ created: 2, skipped: 0, outOfRange: 3 }));
    const user = await mount();
    await user.click(screen.getByRole('button', { name: 'Generar mes' }));
    await user.click(screen.getByRole('button', { name: 'Generar' }));
    expect(
      await screen.findByText('2 liquidaciones generadas · 3 fuera del período del contrato (omitidas)'),
    ).toBeInTheDocument();
  });

  it('CP-2813 — avisa los meses anteriores al cambio que la generación dejó para revisar a mano', async () => {
    mockList(
      () => page([item('l-1')]),
      () => Promise.resolve({ created: 1, skipped: 0, legacyToReview: { count: 1, contracts: [{ contractId: 'c-9', periods: ['2026-12'] }] } }),
    );
    const user = await mount();
    await user.click(screen.getByRole('button', { name: 'Generar mes' }));
    await user.click(screen.getByRole('button', { name: 'Generar' }));
    expect(await screen.findByText('1 mes anterior al cambio quedó para revisar a mano (no se cobran solos):')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Contrato' }).getAttribute('href')).toContain('/contracts/c-9?tab=ajustes');
  });

  it('CP-3214 — la pantalla de generar avisa los meses anteriores al cambio que siguen sin resolver; el aviso diario la abre con ?generar=1', async () => {
    mockList((path) =>
      path === '/liquidaciones/rent-differences/pending-review'
        ? { count: 2, contracts: [{ contractId: 'c-9', property: 'Unidad 9', periods: ['2026-11', '2026-12'] }] }
        : page([item('l-1')]),
    );
    window.history.pushState({}, '', '/es/liquidaciones?generar=1');
    try {
      await mount();
      expect(await screen.findByText('Generar liquidaciones del mes')).toBeInTheDocument();
      expect(await screen.findByText('2 meses anteriores al cambio sin resolver en 1 contrato: no se cobran ni se acreditan solos.')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Unidad 9' }).getAttribute('href')).toContain('/contracts/c-9?tab=ajustes');
    } finally {
      window.history.pushState({}, '', '/es/liquidaciones');
    }
  });

  it('CP-1263 — informa las liquidaciones bloqueadas por un ajuste pendiente al generar', async () => {
    mockList(() => page([item('l-1')]), () => Promise.resolve({ created: 3, skipped: 0, adjustmentPending: 2 }));
    const user = await mount();
    await user.click(screen.getByRole('button', { name: 'Generar mes' }));
    await user.click(screen.getByRole('button', { name: 'Generar' }));
    expect(
      await screen.findByText(
        '3 liquidaciones generadas · 2 con un ajuste pendiente (falta el índice): no se pueden aprobar hasta aplicarlo',
      ),
    ).toBeInTheDocument();
  });

  it('CP-1313 — informa las liquidaciones generadas con avisos', async () => {
    mockList(() => page([item('l-1')]), () => Promise.resolve({ created: 4, skipped: 0, withWarnings: 2 }));
    const user = await mount();
    await user.click(screen.getByRole('button', { name: 'Generar mes' }));
    await user.click(screen.getByRole('button', { name: 'Generar' }));
    expect(
      await screen.findByText('4 liquidaciones generadas · 2 con avisos (alquiler en cero o boletas sin trasladar)'),
    ).toBeInTheDocument();
  });

  it('marca el pago a cuenta y las liquidaciones provisionales', async () => {
    mockList(() =>
      page([item('l-1', { kind: 'PagoACuenta', isProvisional: true }), item('l-2', { kind: 'Mensual' })]),
    );
    await mount();
    expect(await screen.findAllByText('Pago a cuenta')).toHaveLength(1);
    expect(screen.getAllByText('Provisional')).toHaveLength(1);
  });

  it('CP-1798 — marca los borradores cuyo alquiler no coincide con el contrato, o que tienen los importes confirmados', async () => {
    mockList(() =>
      page([
        item('l-1', { status: 'Borrador', rentCheck: { conforming: false, approvable: false } }),
        item('l-2', { status: 'Revision', rentCheck: { conforming: false, approvable: true } }),
        item('l-3', { status: 'Borrador', rentCheck: { conforming: true, approvable: true } }),
        item('l-4', { status: 'Aprobada', rentCheck: null }),
        item('l-5', { status: 'Borrador', rentCheck: { conforming: false, approvable: false, checkFailed: true } }),
      ]),
    );
    await mount();
    expect(await screen.findAllByText('Alquiler distinto del contrato')).toHaveLength(1);
    expect(screen.getAllByText('Importes confirmados')).toHaveLength(1);
    expect(screen.getAllByText('Alquiler sin comprobar')).toHaveLength(1);
  });

  it('muestra el error al fallar la generación y permite cerrar el modal', async () => {
    mockList(() => page([item('l-1')]), undefined, () => Promise.reject(new ApiRequestError(400, 'BAD', 'Sin contratos de prueba')));
    const user = await mount();
    await user.click(screen.getByRole('button', { name: 'Generar mes' }));
    await user.click(screen.getByRole('button', { name: 'Generar' }));
    expect(await screen.findByText('Sin contratos de prueba')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByText('Generar liquidaciones del mes')).not.toBeInTheDocument();
  });

  it('error genérico al generar sin ApiRequestError', async () => {
    mockList(() => page([item('l-1')]), undefined, () => Promise.reject(new Error('x')));
    const user = await mount();
    await user.click(screen.getByRole('button', { name: 'Generar mes' }));
    await user.click(screen.getByRole('button', { name: 'Generar' }));
    expect(await screen.findByText('Error al generar liquidaciones')).toBeInTheDocument();
  });

  it('selecciona el mes, confirma y aprueba en lote los borradores', async () => {
    mockList(
      () => page([item('l-1', { status: 'Borrador' }), item('l-2', { status: 'Revision' })]),
      () => Promise.resolve({ processed: 2, failed: 0, total: 2, failures: [] }),
    );
    const user = await mount();
    await user.click(await screen.findByLabelText('Seleccionar todas'));
    expect(screen.getAllByText('2 seleccionadas').length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'Aprobar 2 liquidaciones' }));
    await user.click(await screen.findByRole('button', { name: 'Confirmar' }));
    expect(await screen.findByText('2 liquidaciones aprobadas')).toBeInTheDocument();
    expect(apiClient).toHaveBeenCalledWith('/liquidaciones/bulk-approve', {
      method: 'POST',
      body: JSON.stringify({ ids: ['l-1', 'l-2'] }),
    });
    expect(screen.queryByRole('button', { name: /^Aprobar/ })).not.toBeInTheDocument();
  });

  it('envía en lote solo las aprobadas, tras confirmar', async () => {
    mockList(
      () => page([item('l-1', { status: 'Aprobada' }), item('l-2', { status: 'Aprobada' })]),
      () => Promise.resolve({ processed: 2, failed: 0, total: 2, failures: [] }),
    );
    const user = await mount();
    await screen.findByLabelText('Seleccionar todas');
    await user.click(screen.getByLabelText('Seleccionar todas'));
    await user.click(screen.getByRole('button', { name: 'Enviar 2 liquidaciones' }));
    expect(await screen.findByText(/se les mandan por correo a los inquilinos/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Confirmar' }));
    expect(await screen.findByText('2 liquidaciones enviadas')).toBeInTheDocument();
    expect(apiClient).toHaveBeenCalledWith('/liquidaciones/bulk-send', {
      method: 'POST',
      body: JSON.stringify({ ids: ['l-1', 'l-2'] }),
    });
  });

  it('cancelar la confirmación no llama a la API', async () => {
    mockList(() => page([item('l-1', { status: 'Aprobada' })]));
    const user = await mount();
    await user.click(await screen.findByLabelText('Seleccionar todas'));
    await user.click(screen.getByRole('button', { name: 'Enviar 1 liquidación' }));
    await user.click(await screen.findByRole('button', { name: 'Cancelar' }));
    expect(apiClient.mock.calls.some(([, init]) => (init as { method?: string } | undefined)?.method)).toBe(false);
  });

  it('deselecciona todas desde la barra de acciones', async () => {
    mockList(() => page([item('l-1'), item('l-2')]));
    const user = await mount();
    await user.click(await screen.findByLabelText('Seleccionar todas'));
    await user.click(screen.getByRole('button', { name: 'Deseleccionar todas' }));
    expect(screen.queryByRole('button', { name: /^Enviar/ })).not.toBeInTheDocument();
  });

  it('muestra el error del lote, con mensaje de API o genérico', async () => {
    mockList(
      () => page([item('l-1', { status: 'Borrador' }), item('l-2', { status: 'Aprobada' })]),
      () => Promise.reject(new ApiRequestError(409, 'X', 'Ya aprobada de prueba')),
    );
    const user = await mount();
    await user.click(await screen.findByLabelText('Seleccionar todas'));
    await user.click(screen.getByRole('button', { name: 'Aprobar 1 liquidación' }));
    await user.click(await screen.findByRole('button', { name: 'Confirmar' }));
    expect(await screen.findByText('Ya aprobada de prueba')).toBeInTheDocument();

    mockList(() => page([item('l-1', { status: 'Borrador' }), item('l-2', { status: 'Aprobada' })]), () => Promise.reject(new Error('x')));
    await user.click(screen.getByRole('button', { name: 'Enviar 1 liquidación' }));
    await user.click(await screen.findByRole('button', { name: 'Confirmar' }));
    expect(await screen.findByText('Error al enviar liquidaciones')).toBeInTheDocument();
    expect(within(document.body).getAllByText('2 seleccionadas').length).toBeGreaterThan(0);
  });
});
