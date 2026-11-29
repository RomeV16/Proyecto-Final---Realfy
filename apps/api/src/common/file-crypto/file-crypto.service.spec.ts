import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { FileCryptoContext } from './envelope';
import { FileKeyUnavailableError } from './errors';
import { FileCryptoModule } from './file-crypto.module';
import { FileCryptoService } from './file-crypto.service';
import { MemoryKeyCheckStore, keyEnv, testMasterKey } from './file-crypto.testing';
import { KEY_CHECK_STORE } from './key-check.store';
import { KeyringService } from './keyring.service';

const ctx: FileCryptoContext = {
  tenantId: 't-1',
  fileId: 'f-1',
  purpose: 'PersonDocument',
  variant: 'Original',
  ownerType: 'Person',
  ownerId: 'p-1',
};

async function moduleWith(env: NodeJS.ProcessEnv) {
  const moduleRef = await Test.createTestingModule({ imports: [FileCryptoModule] })
    .overrideProvider(KEY_CHECK_STORE)
    .useValue(new MemoryKeyCheckStore())
    .overrideProvider(KeyringService)
    .useFactory({ factory: (store: MemoryKeyCheckStore) => new KeyringService(store, env), inject: [KEY_CHECK_STORE] })
    .compile();
  await moduleRef.init();
  return moduleRef;
}

describe('FileCryptoService', () => {
  beforeEach(() => {
    for (const level of ['log', 'warn', 'error'] as const) jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('CP-1722 — el módulo arranca, verifica la clave y cifra, abre y vuelve a envolver', async () => {
    const moduleRef = await moduleWith(keyEnv({ 1: testMasterKey('module-v1') }, 1));
    const files = moduleRef.get(FileCryptoService);
    const sealed = await files.seal(Buffer.from('hola'), ctx);
    expect(sealed.keyVersion).toBe(1);
    expect(await files.open(sealed.object, sealed.envelope, ctx)).toEqual(Buffer.from('hola'));
    const moved = await files.rewrap(sealed.envelope, ctx, { owner: { ownerType: 'Person', ownerId: 'p-2' } });
    expect(await files.open(sealed.object, moved.envelope, { ...ctx, ownerId: 'p-2' })).toEqual(Buffer.from('hola'));
    await moduleRef.close();
  });

  it('CP-1723 — sin clave en producción, toda operación falla cerrado con 503', async () => {
    const moduleRef = await moduleWith({ NODE_ENV: 'production' });
    const files = moduleRef.get(FileCryptoService);
    const fake = Buffer.alloc(67);
    for (const call of [
      () => files.seal(Buffer.from('x'), ctx),
      () => files.open(fake, fake, ctx),
      () => files.rewrap(fake, ctx),
    ]) {
      const err = await call().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(FileKeyUnavailableError);
      expect((err as FileKeyUnavailableError).getStatus()).toBe(503);
    }
    await moduleRef.close();
  });

  it('el módulo real resuelve el entorno del proceso y el almacén de la base', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [FileCryptoModule] })
      .overrideProvider(KEY_CHECK_STORE)
      .useValue(new MemoryKeyCheckStore())
      .compile();
    // Sin KEYRING_ENV, lee process.env: en jest, NODE_ENV=test y la clave de desarrollo.
    await moduleRef.init();
    expect(moduleRef.get(KeyringService).state).toBe('ready');
    await moduleRef.close();
  });
});
