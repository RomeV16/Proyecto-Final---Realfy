import { ForbiddenException } from '@nestjs/common';
import { assertDeletedFilterAllowed, deletedWhere, withDeletedBy } from './deleted-filter';
import { INCLUDE_DELETED } from './soft-delete';

describe('CP-1750: filtro de eliminados en los listados', () => {
  it('exclude no agrega nada, include pone el centinela y only pide deletedAt no nulo', () => {
    expect(deletedWhere('exclude')).toEqual({});
    expect(deletedWhere('include')).toEqual({ deletedAt: INCLUDE_DELETED });
    expect(deletedWhere('only')).toEqual({ deletedAt: { not: null } });
  });

  it('la vista de eliminados queda para los roles que pueden eliminar; include y exclude, para todos', () => {
    const allowed = ['Admin', 'Gerente'];
    expect(() => assertDeletedFilterAllowed('only', ['Admin'], allowed)).not.toThrow();
    // Con varios roles alcanza uno que pueda eliminar (CP-3522).
    expect(() => assertDeletedFilterAllowed('only', ['Ventas', 'Gerente'], allowed)).not.toThrow();
    expect(() => assertDeletedFilterAllowed('include', ['Lectura'], allowed)).not.toThrow();
    expect(() => assertDeletedFilterAllowed('exclude', [], allowed)).not.toThrow();
    for (const roles of [['Ventas'], ['Ventas', 'Lectura'], []]) {
      let err: any;
      try {
        assertDeletedFilterAllowed('only', roles, allowed);
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(ForbiddenException);
      expect(err.getResponse()).toMatchObject({ error: 'DELETED_VIEW_FORBIDDEN' });
    }
  });

  it('agrega deletedBy con una sola consulta por los usuarios', async () => {
    const client = {
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'u-1', firstName: 'Ada', lastName: 'Admin' }]) },
    };
    const rows = await withDeletedBy(client, [
      { id: 'a', deletedById: 'u-1' },
      { id: 'b', deletedById: 'u-1' },
      { id: 'c', deletedById: 'u-borrado' },
      { id: 'd', deletedById: null },
    ]);
    expect(client.user.findMany).toHaveBeenCalledTimes(1);
    expect(client.user.findMany.mock.calls[0][0].where).toEqual({ id: { in: ['u-1', 'u-borrado'] } });
    expect(rows.map((r) => r.deletedBy)).toEqual([
      { id: 'u-1', name: 'Ada Admin' },
      { id: 'u-1', name: 'Ada Admin' },
      { id: 'u-borrado', name: '' },
      null,
    ]);
  });

  it('sin eliminados no consulta usuarios', async () => {
    const client = { user: { findMany: jest.fn() } };
    expect(await withDeletedBy(client, [{ id: 'a', deletedById: null }])).toEqual([{ id: 'a', deletedById: null, deletedBy: null }]);
    expect(client.user.findMany).not.toHaveBeenCalled();
  });
});
