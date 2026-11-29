// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ContractAdjustmentViewSchema } from '@realfy/shared';
import { renderEs } from '../index-data/test-utils';

const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));

import { ApiRequestError } from '@/lib/api-client';
import { ContractAdjustmentsTab } from './contract-adjustments-tab';

/** Un ajuste con la forma exacta con que lo devuelve la API (`ContractAdjustment` serializado). */
const base = {
  id: 'a-1',
  contractId: 'c-1',
  periodNumber: 1,
  adjustmentDate: '2026-04-01T00:00:00.000Z',
  previousAmount: '100000',
  newAmount: '115000',
  percentage: '15',
  currency: 'ARS',
  indexType: 'IPC',
  indexValues: {
    lagMonths: 2,
    base: 'Vigente',
    window: { from: '2026-01-01T00:00:00.000Z', until: '2026-03-01T00:00:00.000Z' },
    observations: [
      { indexType: 'IPC', period: '2026-01', value: '4.5', isEstimate: false },
      { indexType: 'IPC', period: '2026-02', value: '3.1', isEstimate: true },
    ],
    estimated: [{ indexType: 'IPC', period: '2026-02' }],
  },
  notes: null,
  calculatedAt: '2026-03-20T10:00:00.000Z',
  appliedAt: '2026-04-01T09:00:00.000Z',
  isProvisional: false,
};
const applied = ContractAdjustmentViewSchema.parse(base);
const calculated = ContractAdjustmentViewSchema.parse({
  ...base,
  id: 'a-2',
  periodNumber: 2,
  adjustmentDate: '2026-07-01T00:00:00.000Z',
  previousAmount: '115000',
  newAmount: '120000',
  percentage: '4.3478',
  appliedAt: null,
  isProvisional: true,
});

const PREVIEW = {
  period: '2026-07',
  indexType: 'IPC',
  factor: '1.043478',
  currentRent: '115000.00',
  projectedRent: '120000.00',
  projectedDelta: '5000.00',
};

function mockPreview(result: unknown) {
  apiClient.mockImplementation((path: string) =>
    path.endsWith('/preview-adjustment') ? result : Promise.resolve({}),
  );
}

function renderTab(props: Partial<React.ComponentProps<typeof ContractAdjustmentsTab>> = {}) {
  const onApply = vi.fn();
  renderEs(
    <ContractAdjustmentsTab
      contractId="c-1"
      contractStatus="Activo"
      adjustments={[applied, calculated]}
      currency="ARS"
      canAdminister
      onApply={onApply}
      {...props}
    />,
  );
  return onApply;
}

beforeEach(() => {
  apiClient.mockReset();
  mockPreview(Promise.resolve(PREVIEW));
});

describe('ContractAdjustmentsTab (CP-1985)', () => {
  it('lista el historial con los campos que devuelve la API: fecha, índice, importes y variación', async () => {
    renderTab();

    expect(await screen.findByText('Aplicado')).toBeInTheDocument();
    expect(screen.getByText('Calculado')).toBeInTheDocument();
    // `adjustmentDate`, no `scheduledDate`: la fecha no queda en blanco.
    expect(screen.getByText(/1 de abr de 2026/)).toBeInTheDocument();
    expect(screen.getByText(/1 de jul de 2026/)).toBeInTheDocument();
    expect(screen.getAllByText('IPC').length).toBeGreaterThan(0);
    // `percentage`, no `percentageChange`.
    expect(screen.getByText(/\+15 %/)).toBeInTheDocument();
    expect(screen.getByText(/\+4,35 %/)).toBeInTheDocument();
    expect(screen.getByText('A cuenta')).toBeInTheDocument();
    expect(screen.queryByText('Todavía no se aplicaron ajustes')).not.toBeInTheDocument();
  });

  it('el detalle del cálculo muestra la ventana, el rezago y los índices usados, con los estimados marcados', async () => {
    const user = userEvent.setup();
    renderTab();

    await user.click((await screen.findAllByRole('button', { name: 'Ver cálculo' }))[0]);

    const detail = screen.getByTestId('adjustment-detail');
    expect(detail).toHaveTextContent('2 meses');
    expect(detail).toHaveTextContent('2026-01');
    expect(detail).toHaveTextContent('(estimado)');
    await user.click(screen.getByRole('button', { name: 'Ocultar cálculo' }));
    expect(screen.queryByTestId('adjustment-detail')).not.toBeInTheDocument();
  });

  it('un ajuste calculado se aplica desde su fila, y uno aplicado no lo ofrece', async () => {
    const user = userEvent.setup();
    const onApply = renderTab();

    const buttons = await screen.findAllByRole('button', { name: 'Aplicar' });
    expect(buttons).toHaveLength(1);
    await user.click(buttons[0]);
    expect(onApply).toHaveBeenCalledWith('a-2');
  });

  it('sin ajustes, dice que todavía no hay', async () => {
    renderTab({ adjustments: [] });
    expect(await screen.findByText('Todavía no se aplicaron ajustes')).toBeInTheDocument();
  });

  it('pide la vista previa solo a Admin y Gerente con el contrato activo (CP-1986)', async () => {
    renderTab({ canAdminister: false });
    await screen.findByText('Historial de ajustes');
    expect(screen.queryByText('Próximo ajuste proyectado')).not.toBeInTheDocument();
    // La vista previa no se pide (las correcciones de provisorios del contrato se leen aparte).
    expect(apiClient.mock.calls.map(([path]) => path).filter((path) => String(path).endsWith('/preview-adjustment'))).toEqual([]);
  });

  it('en un contrato que no está activo no pide la vista previa y lo explica (CP-1987)', async () => {
    renderTab({ contractStatus: 'Borrador', adjustments: [] });
    expect(await screen.findByText('El contrato no está activo.')).toBeInTheDocument();
    // La vista previa no se pide (las correcciones de provisorios del contrato se leen aparte).
    expect(apiClient.mock.calls.map(([path]) => path).filter((path) => String(path).endsWith('/preview-adjustment'))).toEqual([]);
    expect(screen.queryByText('El contrato no tiene configurado un ajuste por índice.')).not.toBeInTheDocument();
  });

  it('muestra la proyección con los importes en la moneda del contrato', async () => {
    renderTab({ currency: 'USD' });
    expect(await screen.findByText('1,0435')).toBeInTheDocument();
    expect(screen.getByText(/US\$\s?120\.000,00/)).toBeInTheDocument();
  });

  it('un error de la vista previa se avisa con reintento y no como "sin configuración" (CP-1988)', async () => {
    const user = userEvent.setup();
    mockPreview(Promise.reject(new ApiRequestError(500, 'INTERNAL_ERROR', 'Falló')));
    renderTab();

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('El contrato no tiene configurado un ajuste por índice.')).not.toBeInTheDocument();

    mockPreview(Promise.resolve(PREVIEW));
    await user.click(screen.getByRole('button', { name: 'Reintentar' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(screen.getByText('1,0435')).toBeInTheDocument();
  });

  it('un 404 de la vista previa sí significa que no hay ajuste configurado', async () => {
    mockPreview(Promise.reject(new ApiRequestError(404, 'NO_ADJUSTMENT', 'sin ajuste')));
    renderTab();
    expect(await screen.findByText('El contrato no tiene configurado un ajuste por índice.')).toBeInTheDocument();
  });
});
