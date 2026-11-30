import { ConflictException, ExecutionContext, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { DEFAULT_READ_POLICY, UserRole } from '@realfy/shared';
import { firstValueFrom, of, throwError } from 'rxjs';
import { MASK_READS_KEY, READ_RESOURCE_KEY, UNMASKED_READS_KEY } from './read-resource.decorator';
import { ReadPolicyGuard } from './read-policy.guard';
import { ReadMaskInterceptor } from './read-mask.interceptor';
import { ReadPolicyService } from './read-policy.service';
import { fieldsToMask, hasMaskedField, maskFields } from './mask';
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
  const user = (role: UserRole) => ({ role, tenantId: 't1' });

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
    await expect(guard.canActivate(ctx({}, user(UserRole.Admin)))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('rechaza si no hay usuario', async () => {
    const guard = new ReadPolicyGuard(
      reflectorFor({ [READ_RESOURCE_KEY]: 'audit' }),
      policies(async () => DEFAULT_READ_POLICY),
    );
    await expect(guard.canActivate(ctx({}))).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('ReadMaskInterceptor', () => {
  const body = { id: 'p1', dni: '123', cuit: '20-1-2', cbu: 'x', bankAccounts: [{ id: 1 }], name: 'A' };
  const handler = (b: unknown = body) => ({ handle: () => of(b) });
  const resources = ['persons.document', 'persons.bankAccounts'];

  it('no enmascara si el rol puede leer todo', async () => {
    const i = new ReadMaskInterceptor(
      reflectorFor({ [MASK_READS_KEY]: resources }),
      policies(async () => DEFAULT_READ_POLICY),
    );
    const out = await firstValueFrom(
      i.intercept(ctx({}, { role: UserRole.Ventas, tenantId: 't1' }), handler()) as never,
    );
    expect(out).toEqual(body);
  });

  it('enmascara solo los recursos que el rol no puede leer', async () => {
    const i = new ReadMaskInterceptor(
      reflectorFor({ [MASK_READS_KEY]: resources }),
      policies(async () => ({ ...DEFAULT_READ_POLICY, 'persons.document': [UserRole.Admin] })),
    );
    const out = await firstValueFrom(
      i.intercept(ctx({}, { role: UserRole.Ventas, tenantId: 't1' }), handler()) as never,
    );
    expect(out).toEqual({ ...body, dni: null, cuit: null });
  });

  it('el administrador ve todo con una política restrictiva', async () => {
    const i = new ReadMaskInterceptor(
      reflectorFor({ [MASK_READS_KEY]: resources }),
      policies(async () => RESTRICTED),
    );
    const out = await firstValueFrom(
      i.intercept(ctx({}, { role: UserRole.Admin, tenantId: 't1' }), handler()) as never,
    );
    expect(out).toEqual(body);
  });

  it('CP-3252 — sin @MaskReads, al personal se le enmascaran por defecto documentos y cuentas que su rol no lee, a cualquier profundidad', async () => {
    const i = new ReadMaskInterceptor(reflectorFor({}), policies(async () => RESTRICTED));
    const nested = { id: 'l1', contract: { persons: [{ person: body }], lessors: [{ bankAccount: { cbu: 'x', alias: 'a.b' } }] } };
    const out = await firstValueFrom(
      i.intercept(ctx({}, { role: UserRole.Ventas, tenantId: 't1' }), handler(nested)) as never,
    );
    expect(out).toEqual({
      id: 'l1',
      contract: {
        persons: [{ person: { ...body, dni: null, cuit: null, cbu: null, bankAccounts: null } }],
        lessors: [{ bankAccount: null }],
      },
    });
    const liquidaciones = await firstValueFrom(
      i.intercept(ctx({}, { role: UserRole.Liquidaciones, tenantId: 't1' }), handler(nested)) as never,
    );
    expect(liquidaciones).toMatchObject({ contract: { persons: [{ person: { dni: null, cbu: 'x' } }] } });
  });

  it('CP-3253 — el enmascarado por defecto no toca a quien puede leer, ni las rutas con @UnmaskedReads, ni al portal o lo público, y no consulta la política si no hay nada sensible', async () => {
    const loaded = policies(async () => RESTRICTED);
    const plain = new ReadMaskInterceptor(reflectorFor({}), loaded);
    expect(
      await firstValueFrom(plain.intercept(ctx({}, { role: UserRole.Admin, tenantId: 't1' }), handler()) as never),
    ).toEqual(body);
    const nothing = { id: 'x', items: [{ name: 'A', dni: null }] };
    expect(
      await firstValueFrom(plain.intercept(ctx({}, { role: UserRole.Ventas, tenantId: 't1' }), handler(nothing)) as never),
    ).toBe(nothing);
    expect(
      await firstValueFrom(plain.intercept(ctx({}, { personId: 'p1', tenantId: 't1' }), handler()) as never),
    ).toBe(body);
    expect(await firstValueFrom(plain.intercept(ctx({}), handler()) as never)).toBe(body);
    expect(loaded.getPolicy).toHaveBeenCalledTimes(1);

    const byDesign = new ReadMaskInterceptor(reflectorFor({ [UNMASKED_READS_KEY]: 'dato fiscal' }), loaded);
    expect(
      await firstValueFrom(byDesign.intercept(ctx({}, { role: UserRole.Ventas, tenantId: 't1' }), handler()) as never),
    ).toBe(body);
  });

  it('CP-3254 — si la política no se puede cargar, el enmascarado por defecto tapa todo sin rechazar la respuesta', async () => {
    const i = new ReadMaskInterceptor(
      reflectorFor({}),
      policies(async () => {
        throw new Error('db caída');
      }),
    );
    const out = await firstValueFrom(
      i.intercept(ctx({}, { role: UserRole.Admin, tenantId: 't1' }), handler()) as never,
    );
    expect(out).toEqual({ ...body, dni: null, cuit: null, cbu: null, bankAccounts: null });
  });

  it('CP-3255 — un 409 que identifica a otra persona por su CUIT pierde el id para quien no lee documentos', async () => {
    const failing = (response: object) => ({ handle: () => throwError(() => new ConflictException(response)) });
    const taken = { error: 'PERSON_CUIT_EXISTS', message: 'Another person in your organization already has that CUIT/CUIL', personId: 'p9' };
    const provider = { error: 'PROVIDER_ALREADY_EXISTS', message: 'Ya hay un proveedor con ese CUIT.', providerId: 'p9' };
    const run = async (role: UserRole, response: object, meta: Record<string, unknown> = {}) => {
      const i = new ReadMaskInterceptor(reflectorFor(meta), policies(async () => RESTRICTED));
      const err = await firstValueFrom(i.intercept(ctx({}, { role, tenantId: 't1' }), failing(response)) as never).catch((e) => e);
      return (err as ConflictException).getResponse();
    };
    const hidden = await run(UserRole.Ventas, taken);
    expect(hidden).toEqual({ error: 'PERSON_CUIT_EXISTS', message: expect.stringContaining('Admin o a un Gerente') });
    expect(JSON.stringify(hidden)).not.toContain('p9');
    expect(await run(UserRole.Ventas, provider, { [MASK_READS_KEY]: ['persons.document'] })).toEqual({
      error: 'PROVIDER_ALREADY_EXISTS',
      message: expect.stringContaining('Admin o a un Gerente'),
    });
    expect(await run(UserRole.Admin, taken)).toEqual(taken);

    const other = new ReadMaskInterceptor(reflectorFor({}), policies(async () => RESTRICTED));
    const notFound = new NotFoundException({ error: 'PERSON_NOT_FOUND', personId: 'p9' });
    const err = await firstValueFrom(
      other.intercept(ctx({}, { role: UserRole.Ventas, tenantId: 't1' }), { handle: () => throwError(() => notFound) }) as never,
    ).catch((e) => e);
    expect(err).toBe(notFound);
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
        i.intercept(ctx({}, { role: UserRole.Admin, tenantId: 't1' }), handler()) as never,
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

describe('hasMaskedField y la lectura del usuario actual', () => {
  it('CP-3256 — hasMaskedField solo ve un campo con valor; unreadableForCurrentUser no oculta nada fuera de un pedido del personal', async () => {
    const fields = fieldsToMask(['persons.document']);
    expect(hasMaskedField({ a: [{ b: { dni: '1' } }] }, fields)).toBe(true);
    expect(hasMaskedField({ a: [{ b: { dni: null } }], cuit: undefined }, fields)).toBe(false);
    expect(hasMaskedField(new Date(), fields)).toBe(false);

    const service = { unreadable: jest.fn(async () => ['persons.document']) } as unknown as ReadPolicyService;
    const staff = { getUserRole: () => UserRole.Ventas, getTenantId: () => 't1' } as never;
    const system = { getUserRole: () => undefined, getTenantId: () => 't1' } as never;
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
    const restricted = { ...DEFAULT_READ_POLICY, 'persons.document': [UserRole.Admin] };
    const ok = new ReadPolicyService({ baseClient: { tenant: { findUnique: jest.fn(async () => ({ readPolicy: restricted })) } } } as never);
    const both = ['persons.document', 'persons.bankAccounts'] as const;
    expect(await ok.unreadable('t1', UserRole.Ventas, both)).toEqual(['persons.document']);
    expect(await ok.unreadable('t1', UserRole.Admin, both)).toEqual([]);
    expect(await ok.unreadable(undefined, UserRole.Admin, both)).toEqual([...both]);
    const broken = new ReadPolicyService({ baseClient: { tenant: { findUnique: jest.fn(async () => { throw new Error('db'); }) } } } as never);
    expect(await broken.unreadable('t1', UserRole.Admin, both)).toEqual([...both]);
  });
});
