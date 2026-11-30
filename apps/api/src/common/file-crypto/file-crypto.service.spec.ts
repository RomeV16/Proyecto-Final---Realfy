import { Global, Logger, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TenantContextService } from '../tenant/tenant-context.service';
import { FileCryptoUsageError, FileIntegrityError, FileKeyUnavailableError } from './errors';
import { FileCryptoModule } from './file-crypto.module';
import { type FileRef, FileCryptoService } from './file-crypto.service';
import { MemoryKeyCheckStore, keyEnv, testMasterKey } from './file-crypto.testing';
import { KEY_CHECK_STORE } from './key-check.store';
import { envelopeKeyVersion } from './format';
import { KeyringService } from './keyring.service';

const ref: FileRef = { fileId: 'f-1', purpose: 'PersonDocument', variant: 'Original', ownerType: 'Person', ownerId: 'p-1' };

/** Inmobiliaria del "pedido en curso", que cada prueba fija. */
const requestTenant: { id: string | undefined } = { id: 't-1' };

@Global()
@Module({
  providers: [{ provide: TenantContextService, useValue: { getTenantId: () => requestTenant.id } }],
  exports: [TenantContextService],
})
class FakeTenantModule {}

async function moduleWith(env?: NodeJS.ProcessEnv) {
  let builder = Test.createTestingModule({ imports: [FakeTenantModule, FileCryptoModule] })
    .overrideProvider(KEY_CHECK_STORE)
    .useValue(new MemoryKeyCheckStore());
  if (env) {
    builder = builder
      .overrideProvider(KeyringService)
      .useFactory({ factory: (store: MemoryKeyCheckStore) => new KeyringService(store, env, async () => []), inject: [KEY_CHECK_STORE] });
  }
  const moduleRef = await builder.compile();
  await moduleRef.init();
  return moduleRef;
}

describe('FileCryptoService', () => {
  beforeEach(() => {
    requestTenant.id = 't-1';
    for (const level of ['log', 'warn', 'error'] as const) jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('CP-1722 — el módulo arranca, verifica la clave y cifra, abre y vuelve a envolver con la inmobiliaria del pedido', async () => {
    const moduleRef = await moduleWith(keyEnv({ 1: testMasterKey('module-v1') }, 1));
    const files = moduleRef.get(FileCryptoService);
    const sealed = await files.seal(Buffer.from('hola'), ref);
    expect(envelopeKeyVersion(sealed.envelope)).toBe(1);
    expect(await files.open(sealed.object, sealed.envelope, ref)).toEqual(Buffer.from('hola'));
    const moved = await files.rewrap(sealed.envelope, ref, { owner: { ownerType: 'Person', ownerId: 'p-2' } });
    expect(moved.changed).toBe(true);
    expect(await files.open(sealed.object, moved.envelope, { ...ref, ownerId: 'p-2' })).toEqual(Buffer.from('hola'));
    expect((await files.rewrap(moved.envelope, { ...ref, ownerId: 'p-2' })).changed).toBe(false);
    await moduleRef.close();
  });

  it('CP-1727 — la inmobiliaria sale del pedido: otra inmobiliaria no abre, ni pasando un tenantId en la referencia', async () => {
    const moduleRef = await moduleWith(keyEnv({ 1: testMasterKey('module-v1') }, 1));
    const files = moduleRef.get(FileCryptoService);
    const sealed = await files.seal(Buffer.from('de t-1'), ref);

    requestTenant.id = 't-2';
    await expect(files.open(sealed.object, sealed.envelope, ref)).rejects.toBeInstanceOf(FileIntegrityError);
    // Aunque el llamador mande la inmobiliaria de la fila, manda la del pedido.
    const withRowTenant = { ...ref, tenantId: 't-1' } as FileRef;
    await expect(files.open(sealed.object, sealed.envelope, withRowTenant)).rejects.toBeInstanceOf(FileIntegrityError);

    requestTenant.id = undefined;
    await expect(files.seal(Buffer.from('x'), ref)).rejects.toThrow(FileCryptoUsageError);
    await expect(files.open(sealed.object, sealed.envelope, ref)).rejects.toThrow('forTenantWithoutRequest');
    await expect(files.rewrap(sealed.envelope, ref)).rejects.toThrow(FileCryptoUsageError);

    // Fuera de un pedido, la variante explícita.
    const job = files.forTenantWithoutRequest('t-1');
    expect(await job.open(sealed.object, sealed.envelope, ref)).toEqual(Buffer.from('de t-1'));
    expect((await job.rewrap(sealed.envelope, ref)).changed).toBe(false);
    const again = await job.seal(Buffer.from('otro'), ref);
    await expect(files.forTenantWithoutRequest('t-2').open(again.object, again.envelope, ref)).rejects.toBeInstanceOf(FileIntegrityError);
    await moduleRef.close();
  });

  it('CP-1723 — sin clave en producción, toda operación falla cerrado con 503', async () => {
    const moduleRef = await moduleWith({ NODE_ENV: 'production' });
    const files = moduleRef.get(FileCryptoService);
    const fake = Buffer.alloc(67);
    for (const call of [
      () => files.seal(Buffer.from('x'), ref),
      () => files.open(fake, fake, ref),
      () => files.rewrap(fake, ref),
      () => files.forTenantWithoutRequest('t-1').seal(Buffer.from('x'), ref),
    ]) {
      const err = await call().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(FileKeyUnavailableError);
      expect((err as FileKeyUnavailableError).getStatus()).toBe(503);
    }
    await moduleRef.close();
  });

  it('CP-3352 — el nombre original se cifra y se abre con la inmobiliaria del pedido; sin clave, 503', async () => {
    const moduleRef = await moduleWith(keyEnv({ 1: testMasterKey('module-v1') }, 1));
    const files = moduleRef.get(FileCryptoService);
    const sealed = await files.seal(Buffer.from('hola'), ref, { name: 'DNI frente.jpg' });
    expect(await files.openName(sealed.name!, sealed.envelope, ref)).toBe('DNI frente.jpg');
    requestTenant.id = 't-2';
    await expect(files.openName(sealed.name!, sealed.envelope, ref)).rejects.toBeInstanceOf(FileIntegrityError);
    expect(await files.forTenantWithoutRequest('t-1').openName(sealed.name!, sealed.envelope, ref)).toBe('DNI frente.jpg');
    await moduleRef.close();

    const closed = await moduleWith({ NODE_ENV: 'production' });
    const err = await closed.get(FileCryptoService).openName(sealed.name!, sealed.envelope, ref).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FileKeyUnavailableError);
    await closed.close();
  });

  it('el módulo real resuelve el entorno del proceso y el almacén de la base', async () => {
    // Sin entorno propio, lee process.env: en jest, NODE_ENV=test y la clave de desarrollo.
    const moduleRef = await moduleWith();
    expect(moduleRef.get(KeyringService).state).toBe('ready');
    await moduleRef.close();
  });
});
