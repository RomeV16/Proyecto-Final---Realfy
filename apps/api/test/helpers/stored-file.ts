import { randomUUID } from 'node:crypto';
import { rawPrisma } from './raw-prisma';

/**
 * Da de alta la fila de un archivo cifrado ya listo para preparar un `PersonDocument` en las pruebas que escriben
 * directo en la base (el documento exige `fileId`). No sube ningún objeto: la prueba no lo abre.
 */
export async function seedPersonFile(tenantId: string, personId: string, mimeType = 'application/pdf'): Promise<string> {
  const id = randomUUID();
  await rawPrisma().storedFile.create({
    data: {
      id,
      tenantId,
      ownerType: 'Person',
      ownerId: personId,
      purpose: 'PersonDocument',
      dataClass: 'Sensible',
      objectKey: `v1/${tenantId}/${id}`,
      mimeType,
      sizeBytes: 10,
      storedBytes: 40,
      storedSha256: 'a'.repeat(64),
      dekWrapped: new Uint8Array(67),
    },
  });
  return id;
}
