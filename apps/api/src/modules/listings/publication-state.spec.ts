import { isPublishedState, liveListingWhere } from './publication-state';

const NOW = new Date('2026-12-01T12:00:00Z');
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
const listing = (over: Partial<{ operationType: string; status: string; expiresAt: Date | null }> = {}) => ({
  operationType: 'Alquiler',
  status: 'Publicado',
  expiresAt: null,
  ...over,
});
const op = (state: string, operationType = 'Alquiler') => ({ operationType, state });

describe('publication-state (qué es «publicada»)', () => {
  it('CP-4380 — un aviso publicado sin vencer de una operación disponible publica la propiedad', () => {
    expect(isPublishedState({ deleted: false, listings: [listing()], operations: [op('Disponible')] }, NOW)).toBe(true);
    expect(isPublishedState({ deleted: false, listings: [listing({ expiresAt: day(3) })], operations: [op('Disponible')] }, NOW)).toBe(true);
  });

  it('CP-4380 — no está publicada con el aviso vencido, pausado o de otra operación, con la operación no disponible o eliminada', () => {
    const ok = { deleted: false, listings: [listing()], operations: [op('Disponible')] };
    expect(isPublishedState({ ...ok, listings: [listing({ expiresAt: day(-1) })] }, NOW)).toBe(false);
    expect(isPublishedState({ ...ok, listings: [listing({ status: 'Pausado' })] }, NOW)).toBe(false);
    expect(isPublishedState({ ...ok, listings: [listing({ status: 'NoPublicado' })] }, NOW)).toBe(false);
    expect(isPublishedState({ ...ok, listings: [listing({ operationType: 'Venta' })] }, NOW)).toBe(false);
    for (const state of ['Reservado', 'Alquilado', 'Vendido', 'Borrador', 'Suspendido', 'Archivado']) {
      expect(isPublishedState({ ...ok, operations: [op(state)] }, NOW)).toBe(false);
    }
    expect(isPublishedState({ ...ok, deleted: true }, NOW)).toBe(false);
    expect(isPublishedState({ deleted: false, listings: [], operations: [op('Disponible')] }, NOW)).toBe(false);
  });

  it('CP-4380 — cuenta cualquier portal: basta un aviso vigente de una operación disponible', () => {
    const state = {
      deleted: false,
      listings: [listing({ status: 'Pausado' }), listing({ operationType: 'Venta' })],
      operations: [op('Alquilado'), op('Disponible', 'Venta')],
    };
    expect(isPublishedState(state, NOW)).toBe(true);
  });

  it('CP-4380 — el filtro de aviso vigente pide Publicado y sin vencer', () => {
    expect(liveListingWhere(NOW)).toEqual({ status: 'Publicado', OR: [{ expiresAt: null }, { expiresAt: { gt: NOW } }] });
  });
});
