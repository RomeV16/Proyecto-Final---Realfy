import { ConflictException } from '@nestjs/common';
import { applyOperationTransition } from './operation-state';

const operation = { id: 'op-1', operationType: 'Alquiler', state: 'Disponible' };

describe('applyOperationTransition', () => {
  it('CP-2456 — la escritura es condicional: solo pisa la operación si sigue en el estado que se leyó', async () => {
    const db = { propertyOperation: { update: jest.fn().mockResolvedValue({ ...operation, state: 'Reservado' }) } };
    await applyOperationTransition(db, operation, 'Reservado' as any);
    expect(db.propertyOperation.update).toHaveBeenCalledWith({
      where: { id: 'op-1', state: 'Disponible' },
      data: { state: 'Reservado' },
    });
  });

  it('CP-2456 — si otro pedido ya movió la operación responde 409 OPERATION_STATE_CHANGED y no la pisa', async () => {
    const db = { propertyOperation: { update: jest.fn().mockRejectedValue({ code: 'P2025' }) } };
    const err = await applyOperationTransition(db, operation, 'Reservado' as any).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({ error: 'OPERATION_STATE_CHANGED' });
  });

  it('CP-2456 — otro error de la base se propaga tal cual', async () => {
    const db = { propertyOperation: { update: jest.fn().mockRejectedValue(new Error('base caída')) } };
    await expect(applyOperationTransition(db, operation, 'Reservado' as any)).rejects.toThrow('base caída');
  });

  it('CP-2456 — una transición que la máquina no permite se rechaza antes de escribir', async () => {
    const db = { propertyOperation: { update: jest.fn() } };
    await expect(applyOperationTransition(db, operation, 'Vendido' as any)).rejects.toMatchObject({
      response: { error: 'INVALID_TRANSITION' },
    });
    expect(db.propertyOperation.update).not.toHaveBeenCalled();
  });

  it('CP-2456 — las reglas de otras tablas corren después de la máquina y antes de escribir', async () => {
    const db = { propertyOperation: { update: jest.fn() } };
    const rule = jest.fn().mockRejectedValue(new ConflictException({ error: 'STATE_HELD_BY_ACTIVE_CONTRACT' }));
    await expect(applyOperationTransition(db, operation, 'Reservado' as any, rule)).rejects.toBeInstanceOf(ConflictException);
    expect(db.propertyOperation.update).not.toHaveBeenCalled();
  });
});
