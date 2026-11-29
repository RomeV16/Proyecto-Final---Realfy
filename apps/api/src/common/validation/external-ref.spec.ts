import { ConflictException } from '@nestjs/common';
import { rethrowExternalRefConflict, rethrowIfDeletedOwnerConflict } from './external-ref';

describe('rethrowExternalRefConflict', () => {
  it('maps a P2002 on externalRef to EXTERNAL_REF_TAKEN (409)', () => {
    const err = { code: 'P2002', meta: { target: ['tenantId', 'externalRef'] } };
    try {
      rethrowExternalRefConflict(err, 'person');
      throw new Error('should have thrown');
    } catch (e: any) {
      expect(e).toBeInstanceOf(ConflictException);
      expect(e.getResponse().error).toBe('EXTERNAL_REF_TAKEN');
    }
  });

  it('rethrows other unique violations untouched', () => {
    const err = { code: 'P2002', meta: { target: ['tenantId', 'cuit'] } };
    expect(() => rethrowExternalRefConflict(err, 'person')).toThrow();
    try {
      rethrowExternalRefConflict(err, 'person');
    } catch (e) {
      expect(e).toBe(err);
    }
  });

  it('rethrows unknown errors untouched', () => {
    const err = new Error('boom');
    expect(() => rethrowExternalRefConflict(err, 'person')).toThrow(err);
  });
});

describe('rethrowIfDeletedOwnerConflict', () => {
  const codes = { cuit: 'PERSON_CUIT_BELONGS_TO_DELETED', externalRef: 'PERSON_EXTERNAL_REF_BELONGS_TO_DELETED' };
  const delegate = (owner: { id: string } | null) => ({ findFirst: jest.fn().mockResolvedValue(owner) });
  const p2002 = (target: unknown) => ({ code: 'P2002', meta: { target } });

  it('CP-1751 — un CUIT de una persona eliminada responde 409 con su id', async () => {
    const d = delegate({ id: 'p-baja' });
    const err = await rethrowIfDeletedOwnerConflict(p2002(['tenantId', 'cuit']), d, { cuit: '20123456786' }, codes, 'personId').catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({ error: 'PERSON_CUIT_BELONGS_TO_DELETED', personId: 'p-baja' });
    expect(d.findFirst).toHaveBeenCalledWith({ where: { cuit: '20123456786', deletedAt: { not: null } }, select: { id: true } });
  });

  it('reconoce el índice por su nombre y el campo de la referencia', async () => {
    const d = delegate({ id: 'p-ref' });
    const err = await rethrowIfDeletedOwnerConflict(p2002('persons_tenantId_externalRef_key'), d, { externalRef: 'P-1' }, codes, 'personId').catch((e) => e);
    expect(err.getResponse()).toMatchObject({ error: 'PERSON_EXTERNAL_REF_BELONGS_TO_DELETED', personId: 'p-ref' });
  });

  it('no hace nada si el dueño está vivo, si el valor no vino o si el error es otro', async () => {
    await expect(rethrowIfDeletedOwnerConflict(p2002(['tenantId', 'cuit']), delegate(null), { cuit: 'x' }, codes, 'personId')).resolves.toBeUndefined();
    const d = delegate({ id: 'nunca' });
    await expect(rethrowIfDeletedOwnerConflict(p2002(['tenantId', 'cuit']), d, { cuit: null }, codes, 'personId')).resolves.toBeUndefined();
    await expect(rethrowIfDeletedOwnerConflict(new Error('boom'), d, { cuit: 'x' }, codes, 'personId')).resolves.toBeUndefined();
    await expect(rethrowIfDeletedOwnerConflict(p2002(undefined), d, { cuit: 'x' }, codes, 'personId')).resolves.toBeUndefined();
    expect(d.findFirst).not.toHaveBeenCalled();
  });
});
