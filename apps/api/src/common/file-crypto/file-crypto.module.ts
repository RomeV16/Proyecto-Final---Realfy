import { Global, Module } from '@nestjs/common';
import { FileCryptoService } from './file-crypto.service';
import { KEY_CHECK_STORE, PrismaKeyCheckStore } from './key-check.store';
import { KeyringService } from './keyring.service';

/**
 * Clave maestra de datos versionada y cifrado de sobre de archivos (ADR-0021).
 * Independiente del `CryptoModule` de los certificados de ARCA, que conserva su
 * propia clave (`ARCA_MASTER_KEY`) y su formato.
 */
@Global()
@Module({
  providers: [
    KeyringService,
    FileCryptoService,
    { provide: KEY_CHECK_STORE, useClass: PrismaKeyCheckStore },
  ],
  exports: [KeyringService, FileCryptoService],
})
export class FileCryptoModule {}
