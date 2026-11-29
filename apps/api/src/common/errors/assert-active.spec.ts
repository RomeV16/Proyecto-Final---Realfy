import { ConflictException } from '@nestjs/common';
import { assertChangedPersonsActive, assertPersonsActive, assertPropertyActive, changedIds } from './assert-active';

describe('assert-active', () => {
  const client = (inactive: string[]) => ({
    person: { findMany: jest.fn().mockResolvedValue(inactive.map((id) => ({ id }))) },
    property: { findMany: jest.fn().mockResolvedValue(inactive.map((id) => ({ id }))) },
  });

  it('CP-1480 — no consulta si no hay ids', async () => {
    const c = client([]);
    await assertPersonsActive(c, [null, undefined]);
    await assertPropertyActive(c, null);
    expect(c.person.findMany).not.toHaveBeenCalled();
    expect(c.property.findMany).not.toHaveBeenCalled();
  });

  it('deja pasar a las personas y propiedades activas', async () => {
    const c = client([]);
    await expect(assertPersonsActive(c, ['a', 'a', 'b'])).resolves.toBeUndefined();
    expect(c.person.findMany.mock.calls[0][0].where.id.in).toEqual(['a', 'b']);
    await expect(assertPropertyActive(c, 'p')).resolves.toBeUndefined();
  });

  it('CP-1731 — busca solo entre lo eliminado (deletedAt), que la extensión no oculta porque el where lo nombra', async () => {
    const c = client([]);
    await assertPersonsActive(c, ['a']);
    await assertPropertyActive(c, 'p');
    expect(c.person.findMany.mock.calls[0][0].where).toEqual({ id: { in: ['a'] }, deletedAt: { not: null } });
    expect(c.property.findMany.mock.calls[0][0].where).toEqual({ id: 'p', deletedAt: { not: null } });
  });

  it('rechaza con 409 PERSON_INACTIVE si alguna persona está eliminada', async () => {
    const err = await assertPersonsActive(client(['b']), ['a', 'b']).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({ error: 'PERSON_INACTIVE', personIds: ['b'] });
  });

  it('rechaza con 409 PROPERTY_INACTIVE si la propiedad está eliminada', async () => {
    const err = await assertPropertyActive(client(['p']), 'p').catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({ error: 'PROPERTY_INACTIVE' });
  });

  it('CP-1767 — changedIds deja solo lo que no estaba guardado; assertChangedPersonsActive valida solo eso', async () => {
    expect(changedIds(['a', null, 'b'], ['a', 'c', undefined, 'c', 'b'])).toEqual(['c']);
    expect(changedIds(new Set(['a']), ['a'])).toEqual([]);
    expect(changedIds([], ['a', 'b'])).toEqual(['a', 'b']);
    const c = client(['c']);
    await expect(assertChangedPersonsActive(c, ['a'], ['a'])).resolves.toBeUndefined();
    expect(c.person.findMany).not.toHaveBeenCalled();
    const err = await assertChangedPersonsActive(c, ['a'], ['a', 'c']).catch((e) => e);
    expect(err.getResponse()).toMatchObject({ error: 'PERSON_INACTIVE', personIds: ['c'] });
    expect(c.person.findMany.mock.calls[0][0].where.id).toEqual({ in: ['c'] });
  });
});
