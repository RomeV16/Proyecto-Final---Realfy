import { describe, expect, it } from 'vitest';
import { notificationHref } from './notification-links';
import { today as todayIso } from './today';

describe('notificationHref (CP-2016)', () => {
  it.each([
    ['Ticket', 't1', '/tickets/t1'],
    ['Liquidacion', 'l1', '/liquidaciones/l1'],
    ['Contract', 'c1', '/contracts/c1'],
    // CP-2821: los meses para revisar a mano se ven en la pestaña Ajustes del contrato.
    ['ContractRentReview', 'c2', '/contracts/c2?tab=ajustes'],
    // CP-3214: el aviso diario de los que siguen sin resolver lleva a la pantalla de generar.
    ['LegacyRentReviewPending', '2026-12-01', '/liquidaciones?generar=1'],
    ['Property', 'p1', '/properties/p1'],
    ['Person', 'pe1', '/persons/pe1'],
    ['Lead', 'le1', '/leads/le1'],
    ['CollectionCase', 'cc1', '/cobranza/cc1'],
    ['Conversation', 'co1', '/bandeja'],
    ['MessageOutbox', 'mo1', '/mensajeria'],
    ['Messaging', 'me1', '/mensajeria'],
    ['ArcaCertificate', 'ac1', '/configuracion/fiscal'],
    ['ArcaIssuer', 'ai1', '/configuracion/fiscal'],
    // CP-3979: el aviso del Libro IVA lleva a la pantalla fiscal con el período; sin período, solo a la pestaña.
    ['LibroIvaExport', '2026-11', '/configuracion/fiscal?tab=libroIva&period=2026-11'],
    ['LibroIvaExport', 'li1', '/configuracion/fiscal?tab=libroIva'],
  ])('%s lleva a su pantalla', (entityType, entityId, href) => {
    expect(notificationHref(entityType, entityId)).toBe(href);
  });

  it('sin tipo, sin id o con un tipo sin pantalla no hay enlace', () => {
    expect(notificationHref(null, 'x')).toBeUndefined();
    expect(notificationHref('Ticket', null)).toBeUndefined();
    expect(notificationHref('Unknown', 'x')).toBeUndefined();
  });

  it('no distingue mayúsculas del tipo', () => {
    expect(notificationHref('ticket', 't1')).toBe('/tickets/t1');
  });
});

describe('todayIso (CP-2028)', () => {
  it('de 21:00 a 24:00 en Argentina sigue siendo el día de Buenos Aires, no el de UTC', () => {
    // 23:30 del 27/11 en Buenos Aires = 02:30 UTC del 28/11.
    expect(todayIso(new Date('2026-11-28T02:30:00.000Z'))).toBe('2026-11-27');
    expect(todayIso(new Date('2026-11-28T03:00:00.000Z'))).toBe('2026-11-28');
  });
});
