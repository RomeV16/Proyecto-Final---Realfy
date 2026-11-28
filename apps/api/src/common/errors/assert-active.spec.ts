import { ConflictException } from '@nestjs/common';
import { assertPersonsActive, assertPropertyActive } from './assert-active';

describe('assert-active', () => {
  const client = (inactive: string[]) => ({
    person: { findMany: jest.fn().mockResolvedValue(inactive.map((id) => ({ id, isActive: false }))) },
    property: { findMany: jest.fn().mockResolvedValue(inactive.map((id) => ({ id, isActive: false }))) },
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

  it('rechaza con 409 PERSON_INACTIVE si alguna persona está de baja', async () => {
    const err = await assertPersonsActive(client(['b']), ['a', 'b']).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({ error: 'PERSON_INACTIVE', personIds: ['b'] });
  });

  it('rechaza con 409 PROPERTY_INACTIVE si la propiedad está de baja', async () => {
    const err = await assertPropertyActive(client(['p']), 'p').catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({ error: 'PROPERTY_INACTIVE' });
  });
});
