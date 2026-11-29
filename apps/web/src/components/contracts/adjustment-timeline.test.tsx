// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { AdjustmentScheduleViewSchema, ContractAdjustmentViewSchema } from '@realfy/shared';
import { renderEs } from '../index-data/test-utils';
import { AdjustmentTimeline } from './adjustment-timeline';

/** CP-1989 — la línea de tiempo lee los campos que devuelve la API, con sus fechas y variaciones. */
const adjustment = (over: Record<string, unknown>) =>
  ContractAdjustmentViewSchema.parse({
    id: 'a-1',
    contractId: 'c-1',
    periodNumber: 1,
    adjustmentDate: '2026-04-01T00:00:00.000Z',
    previousAmount: '100000',
    newAmount: '110000',
    percentage: '10',
    currency: 'ARS',
    indexType: 'ICL',
    indexValues: null,
    notes: null,
    calculatedAt: '2026-03-20T00:00:00.000Z',
    appliedAt: '2026-04-01T00:00:00.000Z',
    isProvisional: false,
    ...over,
  });

const schedule = (over: Record<string, unknown>) =>
  AdjustmentScheduleViewSchema.parse({
    id: 's-1',
    contractId: 'c-1',
    periodNumber: 3,
    nextAdjustmentDate: '2026-10-01T00:00:00.000Z',
    status: 'Pending',
    ...over,
  });

describe('AdjustmentTimeline', () => {
  it('muestra la fecha y el estado de cada ajuste y de los períodos pendientes', () => {
    renderEs(
      <AdjustmentTimeline
        adjustments={[
          adjustment({}),
          adjustment({
            id: 'a-2',
            periodNumber: 2,
            adjustmentDate: '2026-07-01T00:00:00.000Z',
            previousAmount: '110000',
            newAmount: '115000',
            percentage: '4.5455',
            appliedAt: null,
          }),
        ]}
        schedules={[schedule({})]}
        currency="ARS"
      />,
    );

    expect(screen.getByText('Período 1')).toBeInTheDocument();
    expect(screen.getByText('Aplicado')).toBeInTheDocument();
    expect(screen.getByText('Calculado')).toBeInTheDocument();
    expect(screen.getByText('Pendiente')).toBeInTheDocument();
    // Las tres fechas salen de `adjustmentDate` y `nextAdjustmentDate`.
    expect(screen.getByText(/abr\.? 2026/i)).toBeInTheDocument();
    expect(screen.getByText(/jul\.? 2026/i)).toBeInTheDocument();
    expect(screen.getByText(/oct\.? 2026/i)).toBeInTheDocument();
    expect(screen.getAllByText('ICL').length).toBeGreaterThan(0);
  });

  it('un período con ajuste calculado no se repite como pendiente', () => {
    renderEs(
      <AdjustmentTimeline
        adjustments={[adjustment({ periodNumber: 3, appliedAt: null })]}
        schedules={[schedule({ status: 'Calculated' }), schedule({ id: 's-2', periodNumber: 3 })]}
      />,
    );
    expect(screen.getAllByText('Período 3')).toHaveLength(1);
  });

  it('sin ajustes ni cronograma, lo dice', () => {
    renderEs(<AdjustmentTimeline adjustments={[]} schedules={[]} />);
    expect(screen.getByText('No hay ajustes registrados para este contrato')).toBeInTheDocument();
  });
});
