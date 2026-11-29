// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { today } from '@/lib/today';
import { renderEs } from '../index-data/test-utils';

const { apiClient, auth, downloadFile, toast } = vi.hoisted(() => ({
  apiClient: vi.fn(),
  auth: { role: 'Admin' },
  downloadFile: vi.fn(),
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
}));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u1', role: auth.role, firstName: 'Ana', lastName: 'Prueba' } }),
  useOptionalAuth: () => ({
    user: { id: 'u1', role: auth.role, firstName: 'Ana', lastName: 'Prueba' },
  }),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/es/reports',
}));
vi.mock('@/lib/toast', () => ({ toast }));
vi.mock('@/lib/download', () => ({
  downloadFile: (...args: unknown[]) => downloadFile(...args),
}));
vi.mock('./report-scheduling', () => ({
  ReportSchedulingSection: () => <div data-testid="programacion" />,
}));
// jsdom no mide el contenedor: se le da un tamaño fijo para que el gráfico dibuje.
vi.mock('recharts', async (importOriginal) => {
  const original = await importOriginal<typeof import('recharts')>();
  const { cloneElement } = await import('react');
  return {
    ...original,
    ResponsiveContainer: ({ children }: { children: ReactElement<{ width?: number; height?: number }> }) =>
      cloneElement(children, { width: 640, height: 260 }),
  };
});

import { ApiRequestError } from '@/lib/api-client';
import { ReportsPage } from './reports-page';

const norm = (s: string | null) => (s ?? '').replaceAll(' ', ' ');

/** El "hasta" por defecto: último día del mes en curso (calendario de Buenos Aires; el proceso corre en UTC). */
// El mes actual según el calendario de Buenos Aires (no el de UTC, que de noche ya marca el mes siguiente).
const [YEAR, MONTH] = today().slice(0, 7).split('-').map(Number);
const monthEnd = () => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${YEAR}-${pad(MONTH)}-${pad(new Date(Date.UTC(YEAR, MONTH, 0)).getUTCDate())}`;
};
const range = () => `from=${YEAR}-01-01&to=${monthEnd()}`;

/** Importe en pesos tal como lo escribe la pantalla: `$ 100.000,00`. */
const ARS = (value: string) => new RegExp(`\\$\\s?${value.replace(/\./g, '\\.')}`);

function report(overrides: Record<string, unknown> = {}) {
  return {
    type: 'cashFlow',
    title: 'Flujo de caja',
    columns: ['mes', 'moneda', 'ingresos', 'egresos', 'facturado', 'saldoNeto'],
    rows: [
      { mes: 'octubre de 2026', mesKey: '2026-10', moneda: 'ARS', ingresos: '100000', egresos: '25000.5', facturado: '120000', saldoNeto: '74999.5' },
      { mes: 'noviembre de 2026', mesKey: '2026-11', moneda: 'ARS', ingresos: '90000', egresos: '10000', facturado: '95000', saldoNeto: '80000' },
    ],
    totals: [{ moneda: 'ARS', values: { ingresos: '190000', egresos: '35000.5', facturado: '215000', saldoNeto: '154999.5' } }],
    generatedAt: '2026-11-01T15:30:00.000Z',
    filters: {},
    ...overrides,
  };
}

/** Listados de los selectores y el reporte que se pida. */
function mockApi(result: unknown = report()) {
  apiClient.mockImplementation((path: string) => {
    if (path.startsWith('/persons')) {
      return Promise.resolve({
        items: [
          { id: 'own-1', firstName: 'Ana', lastName: 'Torres' },
          { id: 'own-2', firstName: 'Beto', lastName: 'Baja', deletedAt: '2026-11-01T00:00:00.000Z' },
        ],
      });
    }
    if (path.startsWith('/properties')) {
      return Promise.resolve({ items: [{ id: 'prop-1', title: 'Depto Uno', deletedAt: '2026-11-01T00:00:00.000Z' }] });
    }
    if (path.startsWith('/contracts')) {
      return Promise.resolve({ items: [{ id: 'con-1', status: 'Activo', property: { title: 'Casa Tres' } }] });
    }
    if (path.startsWith('/pipelines')) {
      return Promise.resolve([{ id: 'pip-1', name: 'Embudo de Alquiler' }]);
    }
    return result instanceof Error ? Promise.reject(result) : Promise.resolve(result);
  });
}

const reportCalls = () =>
  apiClient.mock.calls.map((call) => String(call[0])).filter((path) => path.startsWith('/reports/'));

async function pickType(name: string) {
  const user = userEvent.setup();
  renderEs(<ReportsPage />);
  await user.click(screen.getByRole('button', { name: new RegExp(name) }));
  return user;
}

/** Busca en el selector del filtro propio y elige el resultado. */
async function pickEntity(user: ReturnType<typeof userEvent.setup>, label: string, query: string, name: RegExp) {
  await user.type(screen.getByLabelText(label), query);
  await user.click(await screen.findByRole('button', { name }));
}

describe('ReportsPage', () => {
  beforeEach(() => {
    apiClient.mockReset();
    downloadFile.mockReset();
    toast.error.mockReset();
    auth.role = 'Admin';
  });

  it.each(['Admin', 'Gerente', 'Liquidaciones'])('%s accede a los reportes', (role) => {
    auth.role = role;
    renderEs(<ReportsPage />);
    expect(screen.getByRole('heading', { name: 'Reportes' })).toBeInTheDocument();
    expect(screen.getByText(/Elegí un tipo de reporte para verlo acá/)).toBeInTheDocument();
  });

  it.each(['Ventas', 'Soporte', 'Lectura'])('%s ve el aviso de acceso restringido', (role) => {
    auth.role = role;
    renderEs(<ReportsPage />);
    expect(screen.queryByRole('heading', { name: 'Reportes' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Flujo de caja mensual/ })).not.toBeInTheDocument();
  });

  it.each([
    ['Admin', true],
    ['Gerente', true],
    ['Liquidaciones', false],
  ])('%s: programación de envíos visible = %s', (role, visible) => {
    auth.role = role;
    renderEs(<ReportsPage />);
    expect(!!screen.queryByTestId('programacion')).toBe(visible);
  });

  it('genera el flujo de caja al elegirlo, con el mes en el idioma de la pantalla y los importes con su moneda', async () => {
    mockApi();
    await pickType('Flujo de caja mensual');
    await screen.findByText('2 filas');
    await waitFor(() => expect(norm(document.body.textContent)).toMatch(ARS('100.000,00')));
    expect(reportCalls()).toEqual([`/reports/cashFlow?${range()}`]);
    const text = norm(document.body.textContent);
    expect(text).toMatch(ARS('25.000,50'));
    // Los totales llevan la moneda en su rótulo.
    expect(text).toMatch(ARS('190.000,00'));
    expect(text).toContain('Ingresos (ARS)');
    // El mes sale de `mesKey`, no del texto que arma la API.
    expect(screen.getAllByText('Octubre de 2026').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Descargar Excel' })).toBeInTheDocument();
  });

  it('CP-2011 — con monedas distintas no se suman: totales y gráfico por moneda, y los dólares sin "$" de pesos', async () => {
    mockApi(
      report({
        rows: [
          { mes: 'noviembre de 2026', mesKey: '2026-11', moneda: 'ARS', ingresos: '90000', egresos: '10000', facturado: '0', saldoNeto: '80000' },
          { mes: 'noviembre de 2026', mesKey: '2026-11', moneda: 'USD', ingresos: '1500', egresos: '0', facturado: '0', saldoNeto: '1500' },
        ],
        totals: [
          { moneda: 'ARS', values: { ingresos: '90000', egresos: '10000', facturado: '0', saldoNeto: '80000' } },
          { moneda: 'USD', values: { ingresos: '1500', egresos: '0', facturado: '0', saldoNeto: '1500' } },
        ],
      }),
    );
    await pickType('Flujo de caja mensual');
    await screen.findByText('2 filas');

    const text = norm(document.body.textContent);
    expect(text).toContain('Ingresos (ARS)');
    expect(text).toContain('Ingresos (USD)');
    expect(text).toMatch(/US\$\s?1\.500,00/);
    // Nunca la suma de 90.000 pesos con 1.500 dólares.
    expect(text).not.toContain('91.500');
    // Un gráfico por moneda.
    expect(await screen.findByRole('img', { name: 'Flujo de caja mensual (ARS)' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Flujo de caja mensual (USD)' })).toBeInTheDocument();
  });

  it('dibuja el flujo de caja con leyenda y unidad', async () => {
    mockApi();
    await pickType('Flujo de caja mensual');
    expect(await screen.findByRole('img', { name: 'Flujo de caja mensual (ARS)' })).toBeInTheDocument();
    expect(screen.getByText('Importes en ARS, para el período elegido')).toBeInTheDocument();
    // Los meses del eje salen abreviados y con el año corto.
    expect(screen.getByText('oct 26')).toBeInTheDocument();
    expect(screen.getByText('nov 26')).toBeInTheDocument();
  });

  it('no dibuja un gráfico cuando todo el período está en cero', async () => {
    mockApi(
      report({
        rows: [{ mes: 'noviembre de 2026', mesKey: '2026-11', moneda: 'ARS', ingresos: '0', egresos: '0', facturado: '0', saldoNeto: '0' }],
      }),
    );
    await pickType('Flujo de caja mensual');
    await screen.findByText('1 fila');
    expect(screen.queryByRole('img', { name: /Flujo de caja mensual/ })).not.toBeInTheDocument();
  });

  it('CP-1489 — los selectores marcan como eliminadas a las personas y propiedades dadas de baja', async () => {
    apiClient.mockImplementation((path: string) => {
      if (path.startsWith('/persons')) {
        return Promise.resolve({ items: [{ id: 'own-2', firstName: 'Beto', lastName: 'Baja', deletedAt: '2026-11-01T00:00:00.000Z' }] });
      }
      if (path.startsWith('/properties')) {
        return Promise.resolve({ items: [{ id: 'prop-1', title: 'Depto Viejo', deletedAt: '2026-11-01T00:00:00.000Z' }] });
      }
      return Promise.resolve(report());
    });
    let user = await pickType('Estado de cuenta del locador');
    await user.type(screen.getByLabelText('Locador'), 'Ba');
    expect(await screen.findByRole('button', { name: /Beto Baja.*\(eliminado\)|Baja, Beto.*\(eliminado\)/ })).toBeInTheDocument();
    cleanup();
    apiClient.mockClear();
    user = await pickType('Rentabilidad por propiedad');
    await user.type(screen.getByLabelText('Propiedad'), 'Dep');
    expect(await screen.findByRole('button', { name: /Depto Viejo.*\(eliminado\)/ })).toBeInTheDocument();
  });

  it('CP-1489 — el selector de locadores busca también a los eliminados, con búsqueda en el servidor', async () => {
    mockApi();
    const user = await pickType('Estado de cuenta del locador');
    await user.type(screen.getByLabelText('Locador'), 'Ba');
    expect(await screen.findByRole('button', { name: /Beto Baja/ })).toBeInTheDocument();
    expect(apiClient.mock.calls.map((c) => String(c[0]))).toContain(
      '/persons?search=Ba&limit=8&role=Propietario&deleted=include',
    );
  });

  it('CP-1489 — el selector de propiedades incluye las eliminadas', async () => {
    mockApi(report({ rows: [], totals: [] }));
    const user = await pickType('Rentabilidad por propiedad');
    await user.type(screen.getByLabelText('Propiedad'), 'Dep');
    expect(await screen.findByRole('button', { name: /Depto Uno/ })).toBeInTheDocument();
    expect(apiClient.mock.calls.map((c) => String(c[0]))).toContain('/properties?search=Dep&limit=8&deleted=include');
  });

  it('CP-2012 — un error de la búsqueda del selector se avisa y no dice "sin resultados"', async () => {
    apiClient.mockImplementation((path: string) =>
      path.startsWith('/persons') ? Promise.reject(new Error('sin red')) : Promise.resolve(report()),
    );
    const user = await pickType('Estado de cuenta del locador');
    await user.type(screen.getByLabelText('Locador'), 'Ana');
    expect(await screen.findByText('No se pudo buscar personas. Intentá de nuevo.')).toBeInTheDocument();
    expect(screen.queryByText('No hay personas con ese dato')).not.toBeInTheDocument();
  });

  it('el estado de cuenta espera a que se elija el locador', async () => {
    mockApi();
    const user = await pickType('Estado de cuenta del locador');
    expect(reportCalls()).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Generar reporte' }));
    expect(toast.error).toHaveBeenCalledWith('Elegí un locador para ver su estado de cuenta');
    expect(reportCalls()).toEqual([]);
  });

  it('al elegir el locador genera su estado de cuenta', async () => {
    mockApi(
      report({
        type: 'ownerStatement',
        rows: [{ periodo: '2026-10', propiedad: 'Depto Uno', moneda: 'ARS', cobrado: '1000', depositoNeto: '900' }],
        totals: [{ moneda: 'ARS', values: { cobrado: '1000', depositoNeto: '900' } }],
      }),
    );
    const user = await pickType('Estado de cuenta del locador');
    await pickEntity(user, 'Locador', 'Ana', /Ana Torres/);
    await waitFor(() => expect(reportCalls()).toHaveLength(1));
    expect(reportCalls()[0]).toContain('ownerId=own-1');
    await screen.findAllByText('Depto Uno');
  });

  it('al cambiar el locador elegido saca su estado de cuenta y las descargas', async () => {
    mockApi(
      report({
        type: 'ownerStatement',
        rows: [{ periodo: '2026-10', propiedad: 'Depto Uno', moneda: 'ARS', cobrado: '1000', depositoNeto: '900' }],
        totals: [{ moneda: 'ARS', values: { cobrado: '1000', depositoNeto: '900' } }],
      }),
    );
    const user = await pickType('Estado de cuenta del locador');
    await pickEntity(user, 'Locador', 'Ana', /Ana Torres/);
    await screen.findAllByText('Depto Uno');
    expect(screen.getByRole('button', { name: 'Descargar Excel' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Cambiar a Ana Torres/ }));
    await waitFor(() => expect(screen.queryByText('Depto Uno')).not.toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Descargar Excel' })).not.toBeInTheDocument();
    expect(reportCalls()).toHaveLength(1);
  });

  it('propiedad, contrato y embudo se eligen y filtran el reporte', async () => {
    mockApi(report({ rows: [], totals: [] }));
    const user = userEvent.setup();
    renderEs(<ReportsPage />);

    await user.click(screen.getByRole('button', { name: /Rentabilidad por propiedad/ }));
    await pickEntity(user, 'Propiedad', 'Dep', /Depto Uno/);
    await waitFor(() => expect(reportCalls().at(-1)).toContain('propertyId=prop-1'));

    await user.click(screen.getByRole('button', { name: /Resumen de comisiones/ }));
    await pickEntity(user, 'Contrato', 'Cas', /Casa Tres/);
    // Sin `status`: el reporte puede ser de un contrato en cualquier estado.
    expect(apiClient.mock.calls.map((c) => String(c[0]))).toContain('/contracts?search=Cas&limit=8');
    await waitFor(() => expect(reportCalls().at(-1)).toContain('contractId=con-1'));

    await user.click(screen.getByRole('button', { name: /Interesados por etapa/ }));
    await user.selectOptions(await screen.findByLabelText('Embudo'), 'pip-1');
    await waitFor(() => expect(reportCalls().at(-1)).toContain('pipelineId=pip-1'));
    expect(screen.queryByLabelText(/ID /)).not.toBeInTheDocument();
  });

  it('nombra el tipo de comisión y separa embudo y etapa sin raya larga', async () => {
    mockApi(
      report({
        type: 'commissionSummary',
        rows: [
          {
            propiedad: 'Depto Uno',
            propietario: 'Ana Torres',
            periodo: '9/2026',
            tipoComision: 'FixedPercent',
            moneda: 'ARS',
            comision: '100',
            honorarios: '0',
            total: '100',
          },
        ],
        totals: [],
      }),
    );
    const user = await pickType('Resumen de comisiones');
    expect((await screen.findAllByText('Porcentaje')).length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toContain('FixedPercent');

    mockApi(
      report({
        type: 'pipelineAnalytics',
        rows: [{ etapa: 'Embudo de Alquiler — Contactado', leadsActuales: '3', convertidos: '1', perdidos: '0', tasaConversion: '8.3%' }],
        totals: undefined,
      }),
    );
    await user.click(screen.getByRole('button', { name: /Interesados por etapa/ }));
    expect((await screen.findAllByText('Embudo de Alquiler · Contactado')).length).toBeGreaterThan(0);
    expect(screen.getByText('Cantidad de interesados, para el período elegido')).toBeInTheDocument();
    expect(norm(document.body.textContent)).toContain('8,3 %');
  });

  it('muestra morosidad con el total vencido por moneda y cuentas sin decimales', async () => {
    mockApi(
      report({
        type: 'morosidad',
        rows: [
          {
            propiedad: 'Casa Tres',
            inquilino: 'Luis Inventado',
            periodo: '2026-09',
            vencimiento: '2026-09-10',
            diasVencidos: '1500',
            monto: '350000',
            moneda: 'ARS',
          },
          {
            propiedad: 'Casa Cuatro',
            inquilino: 'Mara Inventada',
            periodo: '2026-09',
            vencimiento: '2026-09-10',
            diasVencidos: '10',
            monto: '800',
            moneda: 'USD',
          },
        ],
        summary: { cantidadVencidas: '2' },
        totals: [
          { moneda: 'ARS', values: { monto: '350000' } },
          { moneda: 'USD', values: { monto: '800' } },
        ],
      }),
    );
    await pickType('Morosidad');
    await screen.findByText('2 filas');
    await waitFor(() => expect(norm(document.body.textContent)).toContain('Casa Tres'));
    const text = norm(document.body.textContent);
    expect(text).toMatch(ARS('350.000,00'));
    expect(text).toContain('Total vencido (ARS)');
    expect(text).toContain('Total vencido (USD)');
    expect(text).toMatch(/US\$\s?800,00/);
    expect(text).toContain('1.500');
  });

  it('CP-2013 — descarga el reporte que se ve (sus filtros), en el idioma de la pantalla', async () => {
    mockApi();
    downloadFile.mockResolvedValue(undefined);
    const user = await pickType('Flujo de caja mensual');
    await user.click(await screen.findByRole('button', { name: 'Descargar Excel' }));
    await waitFor(() => expect(downloadFile).toHaveBeenCalledTimes(1));
    expect(downloadFile).toHaveBeenNthCalledWith(
      1,
      `/reports/cashFlow/excel?${range()}&lang=es`,
      expect.stringMatching(/^reporte-cashFlow-\d{4}-\d{2}-\d{2}\.xlsx$/),
      { preferServerName: true },
    );
    await user.click(screen.getByRole('button', { name: 'Descargar PDF' }));
    await waitFor(() => expect(downloadFile).toHaveBeenCalledTimes(2));
    expect(downloadFile.mock.calls[1][0]).toBe(`/reports/cashFlow/pdf?${range()}&lang=es`);
    expect(downloadFile.mock.calls[1][1]).toMatch(/\.pdf$/);
  });

  it('CP-2014 — cambiar las fechas sin generar no cambia lo que se descarga y lo avisa', async () => {
    mockApi();
    downloadFile.mockResolvedValue(undefined);
    const user = await pickType('Flujo de caja mensual');
    await screen.findByText('2 filas');

    const from = screen.getByLabelText<HTMLInputElement>('Desde');
    await user.clear(from);
    await user.type(from, '2026-03-01');
    expect(screen.getByRole('status')).toHaveTextContent('Cambiaste los filtros');

    await user.click(screen.getByRole('button', { name: 'Descargar Excel' }));
    await waitFor(() => expect(downloadFile).toHaveBeenCalledTimes(1));
    // Se descarga el reporte que está en pantalla (rango original), no el que tienen los campos.
    expect(downloadFile.mock.calls[0][0]).toBe(`/reports/cashFlow/excel?${range()}&lang=es`);

    await user.click(screen.getByRole('button', { name: 'Generar reporte' }));
    await waitFor(() => expect(reportCalls().at(-1)).toContain('from=2026-03-01'));
    await waitFor(() => expect(screen.queryByText(/Cambiaste los filtros/)).not.toBeInTheDocument());
  });

  it('avisa si falla la descarga', async () => {
    mockApi();
    downloadFile.mockRejectedValue(new Error('x'));
    const user = await pickType('Flujo de caja mensual');
    await user.click(await screen.findByRole('button', { name: 'Descargar PDF' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('No se pudo descargar el archivo'));
  });

  it('una falla de la carga se muestra con su mensaje y un reintento, no como una tabla vacía', async () => {
    mockApi(new ApiRequestError(400, 'BAD_REQUEST', 'Rango inválido'));
    const user = await pickType('Flujo de caja mensual');
    expect(await screen.findByText('Rango inválido')).toBeInTheDocument();

    mockApi(report());
    await user.click(screen.getByRole('button', { name: 'Reintentar' }));
    await screen.findByText('2 filas');
    expect(screen.queryByText('Rango inválido')).not.toBeInTheDocument();
  });

  it('un error que no viene de la API usa el mensaje genérico del reporte', async () => {
    mockApi(new Error('boom'));
    await pickType('Flujo de caja mensual');
    expect(await screen.findByText('No se pudo generar el reporte')).toBeInTheDocument();
  });

  it('CP-2015 — restablecer vuelve a las fechas iniciales y regenera: no deja el reporte anterior a la vista', async () => {
    mockApi();
    const user = await pickType('Flujo de caja mensual');
    await screen.findByText('2 filas');
    const from = screen.getByLabelText<HTMLInputElement>('Desde');
    await user.clear(from);
    await user.type(from, '2026-03-01');
    await user.click(screen.getByRole('button', { name: 'Generar reporte' }));
    await waitFor(() => expect(reportCalls().at(-1)).toContain('from=2026-03-01'));

    await user.click(screen.getByRole('button', { name: 'Restablecer filtros' }));
    expect(screen.getByLabelText<HTMLInputElement>('Desde').value).toBe(`${YEAR}-01-01`);
    expect(screen.getByLabelText<HTMLInputElement>('Hasta').value).toBe(monthEnd());
    await waitFor(() => expect(reportCalls().at(-1)).toBe(`/reports/cashFlow?${range()}`));
  });

  it('restablecer en el estado de cuenta saca el reporte y las descargas (ya no tiene locador)', async () => {
    mockApi(
      report({
        type: 'ownerStatement',
        rows: [{ periodo: '2026-10', propiedad: 'Depto Uno', moneda: 'ARS', cobrado: '1000', depositoNeto: '900' }],
        totals: [],
      }),
    );
    const user = await pickType('Estado de cuenta del locador');
    await pickEntity(user, 'Locador', 'Ana', /Ana Torres/);
    await screen.findAllByText('Depto Uno');

    await user.click(screen.getByRole('button', { name: 'Restablecer filtros' }));
    await waitFor(() => expect(screen.queryByText('Depto Uno')).not.toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Descargar Excel' })).not.toBeInTheDocument();
  });
});
