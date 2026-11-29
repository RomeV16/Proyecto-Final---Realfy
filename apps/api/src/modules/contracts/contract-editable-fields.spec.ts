import { ConflictException } from '@nestjs/common';
import { ContractStatus, UpdateContractSchema } from '@realfy/shared';
import {
  CONTRACT_FIELD_SPECS,
  CONTRACT_PATCH_FIELDS,
  EDITABLE_FIELDS_BY_STATUS,
  assertContractOpen,
  assertFieldsEditable,
  changedFieldsOf,
  dataToWrite,
  lockContract,
  isLockContention,
  rethrowLockContention,
} from './contract-editable-fields';

const schemaFields = (): string[] => {
  const schema: any = UpdateContractSchema;
  const shape = schema.shape ?? schema._def.schema?.shape ?? schema._def.schema?._def?.schema?.shape;
  return Object.keys(shape);
};

const EXISTING = {
  status: 'Borrador',
  propertyId: 'p1',
  contractType: 'Alquiler',
  startDate: new Date('2026-01-01'),
  endDate: new Date('2027-01-01'),
  actualEndDate: null,
  rentAmount: '100000.00',
  rentCurrency: 'ARS',
  adjustmentType: 'IPC',
  adjustmentPeriod: 'Trimestral',
  customAdjustmentPct: null,
  notes: null,
  externalRef: null,
};

/** Un valor distinto del guardado para cada campo del esquema. */
const DIFFERENT: Record<string, unknown> = {
  status: 'Archivado',
  propertyId: 'p2',
  contractType: 'Venta',
  startDate: '2026-02-01',
  endDate: '2027-02-01',
  actualEndDate: '2027-06-01',
  rentAmount: '120000.00',
  rentCurrency: 'USD',
  adjustmentType: 'ICL',
  adjustmentPeriod: 'Anual',
  customAdjustmentPct: '10.00',
  notes: 'Nota',
  externalRef: 'EXT-1',
  liquidationRules: { prorationMode: 'Mes30' },
};

describe('campos editables del contrato por estado (CP-2064, CP-2350)', () => {
  it('CP-2064 — todo campo del esquema de edición está clasificado, con su comprobador de cambio y su dato a escribir', () => {
    const fields = schemaFields();
    expect(fields.length).toBeGreaterThan(5);
    for (const field of fields) {
      const spec = CONTRACT_FIELD_SPECS[field];
      expect(spec).toBeDefined();
      expect(['draft', 'inForce', 'always', 'archive', 'dedicated']).toContain(spec.cls);
      expect(typeof spec.changed).toBe('function');
      expect(typeof spec.toData).toBe('function');
      // El comprobador detecta un valor distinto y no detecta uno igual al guardado.
      expect(spec.changed({ [field]: DIFFERENT[field] }, EXISTING)).toBe(true);
    }
    // Y al revés: ningún campo clasificado falta en el esquema.
    expect([...fields].sort()).toEqual([...CONTRACT_PATCH_FIELDS].sort());
  });

  it('CP-2350 — un valor igual al guardado no cuenta como cambio, y solo se escribe lo que cambió', () => {
    const same = { notes: null, rentAmount: '100000', rentCurrency: 'ARS', endDate: '2027-01-01', externalRef: null };
    expect(changedFieldsOf(same, EXISTING)).toEqual([]);

    const body = { notes: 'Nota', rentAmount: '100000.00', startDate: '2026-01-01', endDate: '2027-02-01' };
    const changed = changedFieldsOf(body, EXISTING);
    expect(changed).toEqual(['endDate', 'notes']);
    // Nada de `{ ...validated }`: lo que no cambió no viaja a la base.
    expect(dataToWrite(body, changed)).toEqual({ endDate: new Date('2027-02-01'), notes: 'Nota' });
  });

  it('cada estado tiene su lista y un contrato en curso no acepta lo que mueve liquidaciones', () => {
    for (const status of Object.values(ContractStatus)) {
      expect(EDITABLE_FIELDS_BY_STATUS[status]).toBeDefined();
    }
    expect([...EDITABLE_FIELDS_BY_STATUS[ContractStatus.Borrador]].sort()).toEqual(
      CONTRACT_PATCH_FIELDS.filter((f) => CONTRACT_FIELD_SPECS[f].cls !== 'dedicated').sort(),
    );
    expect(EDITABLE_FIELDS_BY_STATUS[ContractStatus.Activo]).toEqual(['endDate', 'notes']);
    for (const locked of ['propertyId', 'startDate', 'rentAmount', 'rentCurrency', 'adjustmentType', 'liquidationRules', 'externalRef', 'actualEndDate']) {
      expect(EDITABLE_FIELDS_BY_STATUS[ContractStatus.Activo]).not.toContain(locked);
      expect(EDITABLE_FIELDS_BY_STATUS[ContractStatus.Vencido]).not.toContain(locked);
    }
    // Un vencido se regulariza con prórroga o renovación: por PATCH solo notas y el paso a Archivado.
    expect(EDITABLE_FIELDS_BY_STATUS[ContractStatus.Vencido]).toEqual(['status', 'notes']);
    for (const status of [ContractStatus.Rescindido, ContractStatus.Renovado]) {
      expect(EDITABLE_FIELDS_BY_STATUS[status]).toEqual(['status', 'notes']);
    }
    expect(EDITABLE_FIELDS_BY_STATUS[ContractStatus.Archivado]).toEqual(['notes']);
  });

  it('un campo bloqueado da 409 con su código según el estado y la prórroga va por su acción', () => {
    expect(() => assertFieldsEditable('Activo', ['rentAmount'])).toThrow(
      expect.objectContaining({ response: expect.objectContaining({ error: 'CONTRACT_NOT_DRAFT', fields: ['rentAmount'] }) }),
    );
    expect(() => assertFieldsEditable('Rescindido', ['endDate'])).toThrow(
      expect.objectContaining({ response: expect.objectContaining({ error: 'CONTRACT_CLOSED' }) }),
    );
    expect(() => assertFieldsEditable('Borrador', ['actualEndDate'])).toThrow(
      expect.objectContaining({ response: expect.objectContaining({ error: 'USE_DEDICATED_ENDPOINT' }) }),
    );
    expect(() => assertFieldsEditable('Activo', ['notes', 'endDate'])).not.toThrow();
    expect(() => assertFieldsEditable('Borrador', EDITABLE_FIELDS_BY_STATUS.Borrador as string[])).not.toThrow();
  });

  it('un contrato cerrado no acepta locadores, convenios ni depósito; un vencido sí', () => {
    for (const status of ['Rescindido', 'Renovado', 'Archivado']) {
      expect(() => assertContractOpen(status)).toThrow(
        expect.objectContaining({ response: expect.objectContaining({ error: 'CONTRACT_CLOSED' }) }),
      );
    }
    for (const status of ['Borrador', 'Activo', 'Vencido']) expect(() => assertContractOpen(status)).not.toThrow();
  });

  it('CP-2350 — esperar el bloqueo del contrato y no obtenerlo responde 409 CONTRACT_BUSY; un conflicto de otro recurso sigue crudo hasta el filtro (LOCK_CONFLICT)', async () => {
    for (const err of [{ code: '40P01' }, { message: 'deadlock detected' }, { meta: { code: '55P03' } }, { code: 'P2034' }]) {
      // El del contrato lo convierte `lockContract` en CONTRACT_BUSY...
      const tx: any = { $queryRaw: jest.fn().mockResolvedValueOnce([]).mockRejectedValueOnce(err) };
      await expect(lockContract(tx, 't1', 'c1')).rejects.toMatchObject({ response: { error: 'CONTRACT_BUSY' } });
      // ...y el de cualquier otro recurso (la fila de la propiedad, una persona) sigue su camino: lo responde el filtro global.
      expect(() => rethrowLockContention(err)).toThrow(expect.objectContaining(err as object));
    }
    const other = new Error('otra cosa');
    expect(() => rethrowLockContention(other)).toThrow(other);
    const busy = new ConflictException({ error: 'CONTRACT_BUSY' });
    expect(() => rethrowLockContention(busy)).toThrow(busy);
  });

  it('CP-2676 — un P2028 que venció esperando es contención (CONTRACT_BUSY); otro P2028 (no se pudo abrir la transacción) tiene su propio aviso', () => {
    const expired = { code: 'P2028', message: 'Transaction API error: Transaction already closed: A query cannot be executed on an expired transaction. The timeout for this transaction was 30000 ms' };
    expect(() => rethrowLockContention(expired)).toThrow(expect.objectContaining({ response: expect.objectContaining({ error: 'CONTRACT_BUSY' }) }));
    const notStarted = { code: 'P2028', message: 'Unable to start a transaction in the given time.' };
    expect(isLockContention(notStarted)).toBe(false);
    expect(() => rethrowLockContention(notStarted)).toThrow(expect.objectContaining({ response: expect.objectContaining({ error: 'TRANSACTION_UNAVAILABLE' }) }));
  });
});
