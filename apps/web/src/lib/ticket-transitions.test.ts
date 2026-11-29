import { describe, expect, it } from 'vitest';
import {
  TicketStatus,
  TICKET_OWN_FLOW_STATUSES,
  getValidTicketTransitions,
  ticketTransitionBlock,
} from '@realfy/shared';

const ALL = Object.values(TicketStatus);
const offered = (from: TicketStatus, ticket: { providerId?: string | null; estimatedAmount?: unknown }) =>
  getValidTicketTransitions(from).filter((to) => !ticketTransitionBlock(to, ticket));

describe('cambio de estado genérico: qué se ofrece desde cada estado', () => {
  it('los estados de presupuesto nunca se ofrecen: se llega cargando y aprobando el presupuesto', () => {
    for (const from of ALL) {
      for (const ticket of [{}, { providerId: 'p', estimatedAmount: 10 }]) {
        for (const to of offered(from, ticket)) expect(TICKET_OWN_FLOW_STATUSES).not.toContain(to);
      }
    }
  });

  it('con proveedor se ofrece ProveedorAsignado desde todo estado que lo permite, y sin proveedor no', () => {
    for (const from of ALL) {
      const allowed = getValidTicketTransitions(from).includes(TicketStatus.ProveedorAsignado);
      expect(offered(from, { providerId: 'p' }).includes(TicketStatus.ProveedorAsignado)).toBe(allowed);
      expect(offered(from, {}).includes(TicketStatus.ProveedorAsignado)).toBe(false);
    }
  });

  it('PendienteAutorizacion se ofrece solo con estimado', () => {
    for (const from of ALL) {
      const allowed = getValidTicketTransitions(from).includes(TicketStatus.PendienteAutorizacion);
      expect(offered(from, { estimatedAmount: '100' }).includes(TicketStatus.PendienteAutorizacion)).toBe(allowed);
      expect(offered(from, {}).includes(TicketStatus.PendienteAutorizacion)).toBe(false);
    }
  });

  it('cada estado con salidas conserva algún camino genérico o su flujo propio', () => {
    // Los que solo salen por flujos propios (p. ej. PendienteAutorizacion → Presupuestado) tienen además Cancelado.
    for (const from of ALL) {
      if (getValidTicketTransitions(from).length === 0) continue;
      expect(offered(from, { providerId: 'p', estimatedAmount: 1 }).length).toBeGreaterThan(0);
    }
  });

  it('tras aprobar un presupuesto (proveedor cargado) se sigue con el proveedor y la ejecución', () => {
    expect(offered(TicketStatus.PresupuestoAprobado, { providerId: 'p' })).toEqual([
      TicketStatus.ProveedorAsignado,
      TicketStatus.EnProgreso,
      TicketStatus.Cancelado,
    ]);
  });

  it('desde el proveedor en camino se sigue con el trabajo realizado o se vuelve a proveedor asignado', () => {
    expect(offered(TicketStatus.ProveedorEnCamino, { providerId: 'p' })).toEqual([
      TicketStatus.TrabajoRealizado,
      TicketStatus.ProveedorAsignado,
    ]);
  });
});
