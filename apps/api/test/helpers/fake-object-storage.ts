/**
 * Almacenamiento falso de los e2e: reemplaza a `OBJECT_STORAGE` (como el S3 de mentira de
 * `boletas-automaticas.e2e-spec.ts`). Vive en `src/` como `*.testing.ts` para que también lo usen las pruebas
 * unitarias, que no pueden importar de `test/`.
 */
export { MemoryObjectStorage as FakeObjectStorage } from '../../src/common/storage/memory-object-storage.testing';
