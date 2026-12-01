import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { DEFAULT_READ_POLICY, UserRole } from '@realfy/shared';
import { firstValueFrom, of } from 'rxjs';
import { MASK_READS_KEY, READ_RESOURCE_KEY, UNMASKED_READS_KEY } from './read-resource.decorator';
import { ReadPolicyGuard } from './read-policy.guard';
import { ReadMaskInterceptor } from './read-mask.interceptor';
import { ReadPolicyService } from './read-policy.service';
import { fieldsToMask, hasMaskedField, maskFields, MAX_MASK_DEPTH } from './mask';
import { maskResources, unreadableForCurrentUser } from './current-reader';

const RESTRICTED = {
  ...DEFAULT_READ_POLICY,
  'persons.bankAccounts': [UserRole.Admin, UserRole.Liquidaciones],
  'persons.document': [UserRole.Admin],
};

function ctx(_meta: Record<string, unknown>, user?: object): ExecutionContext {
  const handler = () => undefined;
  class Cls {}
  return {
    getHandler: () => handler,
    getClass: () => Cls,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

function reflectorFor(meta: Record<string, unknown>): Reflector {
  const reflector = new Reflector();
  jest
    .spyOn(reflector, 'getAllAndOverride')
    .mockImplementation((key) => meta[key as string] as never);
  return reflector;
}

function policies(impl: () => Promise<unknown>): ReadPolicyService {
  return { getPolicy: jest.fn(impl) } as unknown as ReadPolicyService;
}

describe('ReadPolicyGuard', () => {
  const user = (...roles: UserRole[]) => ({ roles, tenantId: 't1' });

  it('deja pasar las rutas sin @ReadResource', async () => {
    const guard = new ReadPolicyGuard(reflectorFor({}), policies(async () => RESTRICTED));
    await expect(guard.canActivate(ctx({}, user(UserRole.Ventas)))).resolves.toBe(true);
  });

  it('deja pasar las rutas públicas', async () => {
    const guard = new ReadPolicyGuard(
      reflectorFor({ isPublic: true, [READ_RESOURCE_KEY]: 'audit' }),
      policies(async () => RESTRICTED),
    );
    await expect(guard.canActivate(ctx({}))).resolves.toBe(true);
  });

  it('permite al rol incluido en la política', async () => {
    const guard = new ReadPolicyGuard(
      reflectorFor({ [READ_RESOURCE_KEY]: 'persons.bankAccounts' }),
      policies(async () => RESTRICTED),
    );
    await expect(guard.canActivate(ctx({}, user(UserRole.Liquidaciones)))).resolves.toBe(true);
  });

  it('rechaza con READ_FORBIDDEN al rol excluido', async () => {
    const guard = new ReadPolicyGuard(
      reflectorFor({ [READ_RESOURCE_KEY]: 'persons.bankAccounts' }),
      policies(async () => RESTRICTED),
    );
    const err = await guard.canActivate(ctx({}, user(UserRole.Ventas))).catch((e) => e);
    expect(err).toBeInstanceOf(ForbiddenException);
    expect(err.getResponse()).toMatchObject({ error: 'READ_FORBIDDEN' });
  });

  it('falla cerrado si la política no se puede cargar', async () => {
    const guard = new ReadPolicyGuard(
      reflectorFor({ [READ_RESOURCE_KEY]: 'audit' }),
      policies(async () => {
        throw new Error('db caída');
      }),
    );
    await expect(guard.canActivate(ctx({}, user(UserRole.Gerente)))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('CP-3282 — deja pasar al Admin sin consultar la política, aunque no cargue; a los demás los rechaza', async () => {
    const broken = policies(async () => {
      throw new Error('política guardada inválida');
    });
    const guard = new ReadPolicyGuard(reflectorFor({ [READ_RESOURCE_KEY]: 'invoices' }), broken);
    await expect(guard.canActivate(ctx({}, user(UserRole.Admin)))).resolves.toBe(true);
    expect(broken.getPolicy).not.toHaveBeenCalled();
    await expect(guard.canActivate(ctx({}, user(UserRole.Liquidaciones)))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rechaza si no hay usuario', async () => {
    const guard = new ReadPolicyGuard(
      reflectorFor({ [READ_RESOURCE_KEY]: 'audit' }),
      policies(async () => DEFAULT_READ_POLICY),
    );
    await expect(guard.canActivate(ctx({}))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('CP-3524 — con varios roles lee si alguno está en la política; el Admin entre otros roles lee sin consultarla; solo `role` no alcanza', async () => {
    const onlyBilling = policies(async () => ({ ...DEFAULT_READ_POLICY, renditions: [UserRole.Admin, UserRole.Liquidaciones] }));
    const guard = new ReadPolicyGuard(reflectorFor({ [READ_RESOURCE_KEY]: 'renditions' }), onlyBilling);
    await expect(guard.canActivate(ctx({}, user(UserRole.Ventas, UserRole.Liquidaciones)))).resolves.toBe(true);
    await expect(guard.canActivate(ctx({}, user(UserRole.Ventas, UserRole.Lectura)))).rejects.toBeInstanceOf(ForbiddenException);
    await expect(guard.canActivate(ctx({}, { role: UserRole.Liquidaciones, tenantId: 't1' }))).rejects.toBeInstanceOf(ForbiddenException);

    const broken = policies(async () => {
      throw new Error('no carga');
    });
    const admin = new ReadPolicyGuard(reflectorFor({ [READ_RESOURCE_KEY]: 'renditions' }), broken);
    await expect(admin.canActivate(ctx({}, user(UserRole.Lectura, UserRole.Admin)))).resolves.toBe(true);
    expect(broken.getPolicy).not.toHaveBeenCalled();
  });
});

describe('ReadMaskInterceptor', () => {
  const body = { id: 'p1', dni: '123', cuit: '20-1-2', cbu: 'x', bankAccounts: [{ id: 1 }], name: 'A' };
  const handler = (b: unknown = body) => ({ handle: () => of(b) });
  const resources = ['persons.document', 'persons.bankAccounts'];

  it('no enmascara si el rol puede leer todo', async () => {
    const i = new ReadMaskInterceptor(
      reflectorFor({ [MASK_READS_KEY]: resources }),
      policies(async () => ({ ...DEFAULT_READ_POLICY, 'persons.document': Object.values(UserRole), 'persons.bankAccounts': Object.values(UserRole) })),
    );
    const out = await firstValueFrom(
      i.intercept(ctx({}, { roles: [UserRole.Ventas], tenantId: 't1' }), handler()) as never,
    );
    expect(out).toEqual(body);
  });

  it('enmascara solo los recursos que el rol no puede leer', async () => {
    const i = new ReadMaskInterceptor(
      reflectorFor({ [MASK_READS_KEY]: resources }),
      policies(async () => ({ ...DEFAULT_READ_POLICY, 'persons.document': [UserRole.Admin], 'persons.bankAccounts': Object.values(UserRole) })),
    );
    const out = await firstValueFrom(
      i.intercept(ctx({}, { roles: [UserRole.Ventas], tenantId: 't1' }), handler()) as never,
    );
    expect(out).toEqual({ ...body, dni: null, cuit: null });
  });

  it('el administrador ve todo con una política restrictiva', async () => {
    const i = new ReadMaskInterceptor(
      reflectorFor({ [MASK_READS_KEY]: resources }),
      policies(async () => RESTRICTED),
    );
    const out = await firstValueFrom(
      i.intercept(ctx({}, { roles: [UserRole.Admin], tenantId: 't1' }), handler()) as never,
    );
    expect(out).toEqual(body);
  });

  it('CP-3252 — sin @MaskReads, al personal se le enmascaran por defecto documentos y cuentas que su rol no lee, a cualquier profundidad', async () => {
    const i = new ReadMaskInterceptor(reflectorFor({}), policies(async () => RESTRICTED));
    const nested = { id: 'l1', contract: { persons: [{ person: body }], lessors: [{ bankAccount: { cbu: 'x', alias: 'a.b' } }] } };
    const out = await firstValueFrom(
      i.intercept(ctx({}, { roles: [UserRole.Ventas], tenantId: 't1' }), handler(nested)) as never,
    );
    expect(out).toEqual({
      id: 'l1',
      contract: {
        persons: [{ person: { ...body, dni: null, cuit: null, cbu: null, bankAccounts: null } }],
        lessors: [{ bankAccount: null }],
      },
    });
    const liquidaciones = await firstValueFrom(
      i.intercept(ctx({}, { roles: [UserRole.Liquidaciones], tenantId: 't1' }), handler(nested)) as never,
    );
    expect(liquidaciones).toMatchObject({ contract: { persons: [{ person: { dni: null, cbu: 'x' } }] } });
  });

  it('CP-3253 — el enmascarado por defecto no toca a quien puede leer, ni las rutas con @UnmaskedReads, ni al portal o lo público, y no consulta la política si no hay nada sensible', async () => {
    const loaded = policies(async () => RESTRICTED);
    const plain = new ReadMaskInterceptor(reflectorFor({}), loaded);
    expect(
      await firstValueFrom(plain.intercept(ctx({}, { roles: [UserRole.Admin], tenantId: 't1' }), handler()) as never),
    ).toEqual(body);
    const nothing = { id: 'x', items: [{ name: 'A', dni: null }] };
    expect(
      await firstValueFrom(plain.intercept(ctx({}, { roles: [UserRole.Ventas], tenantId: 't1' }), handler(nothing)) as never),
    ).toBe(nothing);
    expect(
      await firstValueFrom(plain.intercept(ctx({}, { personId: 'p1', tenantId: 't1' }), handler()) as never),
    ).toBe(body);
    expect(await firstValueFrom(plain.intercept(ctx({}), handler()) as never)).toBe(body);
    expect(loaded.getPolicy).not.toHaveBeenCalled();

    const byDesign = new ReadMaskInterceptor(reflectorFor({ [UNMASKED_READS_KEY]: 'dato fiscal' }), loaded);
    expect(
      await firstValueFrom(byDesign.intercept(ctx({}, { roles: [UserRole.Ventas], tenantId: 't1' }), handler()) as never),
    ).toBe(body);
  });

  it('CP-3380 — el nombre original de un archivo (persons.files) se enmascara por defecto en cualquier respuesta a quien no abre documentos', async () => {
    const i = new ReadMaskInterceptor(reflectorFor({}), policies(async () => DEFAULT_READ_POLICY));
    const files = { id: 'p1', documents: [{ id: 'd1', file: { id: 'f1', mimeType: 'application/pdf', originalName: 'DNI de Fulano.pdf' } }] };
    const ventas = await firstValueFrom(i.intercept(ctx({}, { roles: [UserRole.Ventas], tenantId: 't1' }), handler(files)) as never);
    expect(ventas).toEqual({ id: 'p1', documents: [{ id: 'd1', file: { id: 'f1', mimeType: 'application/pdf', originalName: null } }] });
    const gerente = await firstValueFrom(i.intercept(ctx({}, { roles: [UserRole.Gerente], tenantId: 't1' }), handler(files)) as never);
    expect(gerente).toEqual(files);
    expect(fieldsToMask(['persons.files'])).toEqual(new Set(['originalName']));
  });

  it('CP-3254 — sin la política cargada, el enmascarado por defecto rechaza con 403 a quien no es Admin (como @MaskReads)', async () => {
    const i = new ReadMaskInterceptor(
      reflectorFor({}),
      policies(async () => {
        throw new Error('db caída');
      }),
    );
    const err = await firstValueFrom(
      i.intercept(ctx({}, { roles: [UserRole.Ventas], tenantId: 't1' }), handler()) as never,
    ).catch((e) => e);
    expect(err).toBeInstanceOf(ForbiddenException);
    expect((err as ForbiddenException).getResponse()).toMatchObject({ error: 'READ_FORBIDDEN' });
  });

  it('CP-3269 — el Admin lee todo por esquema: no se le enmascara ni se consulta la política, aunque no cargue', async () => {
    const broken = policies(async () => {
      throw new Error('db caída');
    });
    const plain = new ReadMaskInterceptor(reflectorFor({}), broken);
    expect(await firstValueFrom(plain.intercept(ctx({}, { roles: [UserRole.Admin], tenantId: 't1' }), handler()) as never)).toEqual(body);
    const explicit = new ReadMaskInterceptor(reflectorFor({ [MASK_READS_KEY]: resources }), broken);
    expect(await firstValueFrom(explicit.intercept(ctx({}, { roles: [UserRole.Admin], tenantId: 't1' }), handler()) as never)).toEqual(body);
    expect(broken.getPolicy).not.toHaveBeenCalled();
  });

  it('CP-3270 — un @MaskReads explícito se suma al enmascarado por defecto: no deja de tapar documentos ni cuentas', async () => {
    const i = new ReadMaskInterceptor(
      reflectorFor({ [MASK_READS_KEY]: ['contracts.commission'] }),
      policies(async () => ({ ...RESTRICTED, 'contracts.commission': [UserRole.Admin] })),
    );
    const withCommission = { ...body, commission: { percentage: 5 } };
    const out = await firstValueFrom(
      i.intercept(ctx({}, { roles: [UserRole.Ventas], tenantId: 't1' }), handler(withCommission)) as never,
    );
    expect(out).toEqual({ ...body, dni: null, cuit: null, cbu: null, bankAccounts: null, commission: null });
  });

  it('CP-3271 — una escritura de quien no es Admin consulta la política antes de ejecutarse: si no carga, 403 sin escribir', async () => {
    const run = jest.fn(() => of(body));
    const i = new ReadMaskInterceptor(
      reflectorFor({}),
      policies(async () => {
        throw new Error('db caída');
      }),
    );
    const write = {
      getHandler: () => () => undefined,
      getClass: () => class {},
      switchToHttp: () => ({ getRequest: () => ({ user: { roles: [UserRole.Ventas], tenantId: 't1' }, method: 'POST' }) }),
    } as unknown as ExecutionContext;
    const err = await firstValueFrom(i.intercept(write, { handle: run }) as never).catch((e) => e);
    expect(err).toBeInstanceOf(ForbiddenException);
    expect(run).not.toHaveBeenCalled();
  });

  it('falla cerrado si la política no se puede cargar', async () => {
    const i = new ReadMaskInterceptor(
      reflectorFor({ [MASK_READS_KEY]: resources }),
      policies(async () => {
        throw new Error('db caída');
      }),
    );
    await expect(
      firstValueFrom(
        i.intercept(ctx({}, { roles: [UserRole.Gerente], tenantId: 't1' }), handler()) as never,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('sin usuario enmascara todo', async () => {
    const i = new ReadMaskInterceptor(
      reflectorFor({ [MASK_READS_KEY]: resources }),
      policies(async () => DEFAULT_READ_POLICY),
    );
    const out = await firstValueFrom(i.intercept(ctx({}), handler()) as never);
    expect(out).toMatchObject({ dni: null, cuit: null, cbu: null, bankAccounts: null });
  });

  it('CP-3524 — con varios roles un campo se enmascara solo si ninguno de sus roles lo lee; el Admin entre otros no se enmascara', async () => {
    const policy = policies(async () => ({
      ...DEFAULT_READ_POLICY,
      'persons.document': [UserRole.Admin, UserRole.Liquidaciones],
      'persons.bankAccounts': [UserRole.Admin],
    }));
    const i = new ReadMaskInterceptor(reflectorFor({}), policy);
    const run = (roles: UserRole[]) =>
      firstValueFrom(i.intercept(ctx({}, { roles, tenantId: 't1' }), handler()) as never);
    expect(await run([UserRole.Ventas, UserRole.Liquidaciones])).toEqual({ ...body, cbu: null, bankAccounts: null });
    expect(await run([UserRole.Ventas])).toEqual({ ...body, dni: null, cuit: null, cbu: null, bankAccounts: null });
    expect(await run([UserRole.Lectura, UserRole.Admin])).toEqual(body);
  });
});

describe('maskFields', () => {
  it('recorre arreglos y objetos anidados sin tocar fechas ni mutar la entrada', () => {
    const date = new Date('2026-01-01');
    const input = { list: [{ dni: '1', at: date, inner: { cuit: 'x', keep: 1 } }] };
    const out = maskFields(input, fieldsToMask(['persons.document']));
    expect(out).toEqual({ list: [{ dni: null, at: date, inner: { cuit: null, keep: 1 } }] });
    expect(input.list[0].dni).toBe('1');
    expect(out.list[0].at).toBe(date);
  });

  it('una comisión se enmascara como contracts.commission', () => {
    expect(maskFields({ commission: { type: 'x' }, id: 1 }, fieldsToMask(['contracts.commission']))).toEqual({
      commission: null,
      id: 1,
    });
  });
});

describe('maskFields: profundidad, ciclos, lo que no recorre y el alias de una cuenta (CP-3273)', () => {
  const bank = fieldsToMask(['persons.bankAccounts']);

  it('CP-3273 — corta en null más allá del límite y en un ciclo, sin desbordar la pila, y no recorre clases, Map, Set ni toJSON', () => {
    let deep: Record<string, unknown> = { dni: '1' };
    for (let i = 0; i < 20000; i++) deep = { child: deep };
    expect(() => maskFields(deep, fieldsToMask(['persons.document']))).not.toThrow();
    expect(hasMaskedField(deep, fieldsToMask(['persons.document']))).toBe(true);
    let cut: unknown = maskFields(deep, fieldsToMask(['persons.document']));
    for (let i = 0; i < MAX_MASK_DEPTH; i++) cut = (cut as Record<string, unknown>).child;
    expect(cut).toBeNull();

    const cyclic: Record<string, unknown> = { dni: '1', name: 'A' };
    cyclic.self = cyclic;
    expect(maskFields(cyclic, fieldsToMask(['persons.document']))).toEqual({ dni: null, name: 'A', self: null });
    expect(hasMaskedField({ a: cyclic }, fieldsToMask(['persons.document']))).toBe(true);

    class Row {
      dni = '1';
    }
    const opaque = { row: new Row(), map: new Map([['dni', '1']]), set: new Set(['1']), custom: { dni: '1', toJSON: () => ({ dni: '1' }) } };
    const out = maskFields(opaque, fieldsToMask(['persons.document']));
    expect(out.row).toBe(opaque.row);
    expect(out.map).toBe(opaque.map);
    expect(out.custom).toBe(opaque.custom);
    expect(hasMaskedField(opaque, fieldsToMask(['persons.document']))).toBe(false);
  });

  it('CP-3273 — el alias y el titular se tapan solo dentro de una fila de cuenta (con cbu); otro alias queda', () => {
    const body = {
      block: { alias: 'clausula-garantia' },
      keys: [{ holder: 'Oficina' }],
      account: { cbu: null, alias: 'mi.alias', holder: 'Ana' },
    };
    expect(maskFields(body, bank)).toEqual({
      block: { alias: 'clausula-garantia' },
      keys: [{ holder: 'Oficina' }],
      account: { cbu: null, alias: null, holder: null },
    });
    expect(hasMaskedField({ account: { cbu: null, alias: 'mi.alias' } }, bank)).toBe(true);
    expect(hasMaskedField({ block: { alias: 'x' } }, bank)).toBe(false);
    expect(maskFields(body, fieldsToMask(['persons.document']))).toEqual(body);
  });
});

describe('hasMaskedField y la lectura del usuario actual', () => {
  it('CP-3256 — hasMaskedField solo ve un campo con valor; unreadableForCurrentUser no oculta nada fuera de un pedido del personal', async () => {
    const fields = fieldsToMask(['persons.document']);
    expect(hasMaskedField({ a: [{ b: { dni: '1' } }] }, fields)).toBe(true);
    expect(hasMaskedField({ a: [{ b: { dni: null } }], cuit: undefined }, fields)).toBe(false);
    expect(hasMaskedField(new Date(), fields)).toBe(false);

    const service = { unreadable: jest.fn(async () => ['persons.document']) } as unknown as ReadPolicyService;
    const staff = { getUserRoles: () => [UserRole.Ventas], getTenantId: () => 't1' } as never;
    const system = { getUserRoles: () => [], getTenantId: () => 't1' } as never;
    expect(await unreadableForCurrentUser(service, staff)).toEqual(['persons.document']);
    expect(await unreadableForCurrentUser(service, system)).toEqual([]);
    expect(await unreadableForCurrentUser(undefined, staff)).toEqual([]);
    expect(maskResources({ dni: '1', name: 'A' }, ['persons.document'])).toEqual({ dni: null, name: 'A' });
    const same = { dni: '1' };
    expect(maskResources(same, [])).toBe(same);
  });
});

describe('ReadPolicyService', () => {
  const make = (row: unknown) => {
    const prisma = {
      baseClient: {
        tenant: {
          findUnique: jest.fn().mockResolvedValue(row),
          update: jest.fn().mockResolvedValue({}),
        },
      },
    };
    return { service: new ReadPolicyService(prisma as never), prisma };
  };

  it('null guardado resuelve la política por defecto', async () => {
    const { service } = make({ readPolicy: null });
    await expect(service.getPolicy('t1')).resolves.toEqual(DEFAULT_READ_POLICY);
  });

  it('devuelve la política guardada', async () => {
    const { service } = make({ readPolicy: RESTRICTED });
    await expect(service.getPolicy('t1')).resolves.toEqual(RESTRICTED);
  });

  it('lanza si la inmobiliaria no existe o lo guardado es inválido', async () => {
    await expect(make(null).service.getPolicy('x')).rejects.toThrow();
    await expect(make({ readPolicy: { audit: 1 } }).service.getPolicy('x')).rejects.toThrow();
  });

  it('guarda la política', async () => {
    const { service, prisma } = make({});
    await service.setPolicy('t1', RESTRICTED);
    expect(prisma.baseClient.tenant.update).toHaveBeenCalledWith({
      where: { id: 't1' },
      data: { readPolicy: RESTRICTED },
    });
  });
});

describe('ReadPolicyService.unreadable', () => {
  it('CP-3257 — devuelve lo que el rol no lee; sin usuario o sin política cargable, todo (falla cerrado)', async () => {
    const restricted = { ...DEFAULT_READ_POLICY, 'persons.document': [UserRole.Admin], 'persons.bankAccounts': Object.values(UserRole) };
    const ok = new ReadPolicyService({ baseClient: { tenant: { findUnique: jest.fn(async () => ({ readPolicy: restricted })) } } } as never);
    const both = ['persons.document', 'persons.bankAccounts'] as const;
    expect(await ok.unreadable('t1', [UserRole.Ventas], both)).toEqual(['persons.document']);
    expect(await ok.unreadable('t1', [UserRole.Admin], both)).toEqual([]);
    expect(await ok.unreadable(undefined, [UserRole.Admin], both)).toEqual([...both]);
    expect(await ok.unreadable('t1', [], both)).toEqual([...both]);
    const broken = new ReadPolicyService({ baseClient: { tenant: { findUnique: jest.fn(async () => { throw new Error('db'); }) } } } as never);
    expect(await broken.unreadable('t1', [UserRole.Admin], both)).toEqual([...both]);
  });

  it('CP-3524 — con varios roles se oculta solo lo que ninguno de sus roles lee', async () => {
    const restricted = {
      ...DEFAULT_READ_POLICY,
      'persons.document': [UserRole.Admin, UserRole.Liquidaciones],
      'persons.bankAccounts': [UserRole.Admin],
    };
    const ok = new ReadPolicyService({ baseClient: { tenant: { findUnique: jest.fn(async () => ({ readPolicy: restricted })) } } } as never);
    const both = ['persons.document', 'persons.bankAccounts'] as const;
    expect(await ok.unreadable('t1', [UserRole.Ventas, UserRole.Liquidaciones], both)).toEqual(['persons.bankAccounts']);
    expect(await ok.unreadable('t1', [UserRole.Ventas], both)).toEqual([...both]);
  });
});
