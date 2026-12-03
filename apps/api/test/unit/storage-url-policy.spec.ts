import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { byCode } from '../../src/common/compare';

/**
 * Política del almacén de archivos (ADR-0024): ningún dato guarda ni entrega una dirección del almacenamiento
 * privado, y nadie fuera de `common/storage/` habla con el proveedor. Lo que hoy todavía lo hace está en las listas
 * de pendientes, cada entrada con el cambio que la retira; quedó vacía en S9. Un
 * modelo, un archivo o un `FileInterceptor` nuevo que no cumpla hace fallar esta prueba.
 */

const API_ROOT = join(__dirname, '../..');
const SRC = join(API_ROOT, 'src');
const schema = readFileSync(join(API_ROOT, 'prisma/schema.prisma'), 'utf8');

/** Campos con nombre de dirección o clave que no son del almacenamiento privado, y por qué. */
const ALLOWED_URL_FIELDS: Record<string, string> = {
  'ErasurePurgeIntent.objectKey': 'clave de un objeto del almacenamiento pendiente de borrar en una supresión; sin datos personales',
  'Tenant.logoUrl': 'enlace público que carga la inmobiliaria (su logo)',
  'PropertyListing.externalUrl': 'enlace al aviso en el portal externo',
  'PowerOfAttorney.documentUrl': 'enlace que carga el usuario (Drive y similares), fuera del sistema',
  'ContractAgreement.documentUrl': 'enlace que carga el usuario, fuera del sistema',
  'TicketQuote.documentUrl': 'enlace que carga el usuario, fuera del sistema',
  'ServiceBill.receiptUrl': 'enlace que carga el usuario, fuera del sistema',
  'PowerOfAttorney.groupKey': 'agrupa poderes; no es una clave del almacenamiento',
  'Service.providerKey': 'identificador del proveedor de boletas',
  'BillDocument.providerKey': 'identificador del proveedor de boletas',
  'BillFetchRun.providerKey': 'identificador del proveedor de boletas',
  'MessageOutbox.templateKey': 'plantilla del mensaje',
  'MessageOutbox.idempotencyKey': 'clave de idempotencia del envío',
  'StoredFile.objectKey': 'el propio almacén: clave opaca que nunca sale en una respuesta',
  'StoredFile.legacyObjectKey': 'el propio almacén: clave del original en claro de un archivo migrado, hasta que `ops:purge-legacy-files` lo borra',
  'StoredFile.publicKey': 'copia pública de una foto publicada (S6)',
};

/** Columnas que todavía guardan una dirección del almacenamiento. Vacía desde S9: el archivo de cada fila es su `fileId`. */
const PENDING_URL_FIELDS: Record<string, string> = {};

/** Archivos de `src/` que todavía usan el SDK o las direcciones del almacenamiento fuera de `common/storage/`. Vacía desde S9. */
const PENDING_SDK_FILES: Record<string, string> = {};

/** Controladores con subida que todavía no pasan por el almacén, o que no guardan el archivo. */
const PENDING_UPLOAD_CONTROLLERS: Record<string, string> = {
  'modules/import-export/import-export.controller.ts': 'no guarda el archivo: lo lee en memoria y lo descarta',
};

/** `FileInterceptor` sin `limits.fileSize`. */
const PENDING_UNLIMITED_UPLOADS: Record<string, string> = {
};

const SDK_NAMES = /\b(getObjectUrl|getPresignedUrl|GetObjectCommand|PutObjectCommand|S3Client)\b/;

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (entry.endsWith('.ts') && !entry.endsWith('.spec.ts') && !entry.endsWith('.testing.ts')) out.push(full);
  }
  return out;
}

const rel = (file: string) => relative(SRC, file).split('\\').join('/');
const keys = (o: Record<string, string>) => Object.keys(o).sort(byCode);

function storageLikeFields(): string[] {
  const found: string[] = [];
  for (const m of schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)) {
    for (const line of m[2].split('\n')) {
      const field = /^\s+(\w+)\s+\S+/.exec(line);
      if (!field || /^\s*(\/\/|@@)/.test(line)) continue;
      if (field[1] === 'url' || /(Url|Key|Path)$/.test(field[1])) found.push(`${m[1]}.${field[1]}`);
    }
  }
  return found.sort(byCode);
}

/** Argumentos de cada `FileInterceptor(`/`FilesInterceptor(` del texto, hasta su paréntesis de cierre. */
function interceptorCalls(text: string): string[] {
  const calls: string[] = [];
  for (const m of text.matchAll(/\bFiles?Interceptor\(/g)) {
    let depth = 1;
    let i = (m.index ?? 0) + m[0].length;
    const start = i;
    while (i < text.length && depth > 0) {
      if (text[i] === '(') depth++;
      else if (text[i] === ')') depth--;
      i++;
    }
    calls.push(text.slice(start, i - 1));
  }
  return calls;
}

describe('política del almacén de archivos (ADR-0024)', () => {
  const files = sourceFiles(SRC);

  it('CP-3360 — todo campo con nombre de dirección o clave está permitido con su motivo o pendiente con el cambio que lo retira', () => {
    const fields = storageLikeFields();
    const unlisted = fields.filter((f) => !(f in ALLOWED_URL_FIELDS) && !(f in PENDING_URL_FIELDS));
    expect(unlisted).toEqual([]);
    // Las listas no nombran campos que ya no existen: la de pendientes se achica cuando un cambio los quita.
    expect([...keys(ALLOWED_URL_FIELDS), ...keys(PENDING_URL_FIELDS)].filter((f) => !fields.includes(f))).toEqual([]);
    expect(keys(ALLOWED_URL_FIELDS).filter((f) => f in PENDING_URL_FIELDS)).toEqual([]);
  });

  it('CP-3361 — fuera de common/storage/, solo los pendientes usan el SDK o arman direcciones del almacenamiento', () => {
    const users = files
      .filter((f) => !rel(f).startsWith('common/storage/') && SDK_NAMES.test(readFileSync(f, 'utf8')))
      .map(rel)
      .sort(byCode);
    expect(users).toEqual(keys(PENDING_SDK_FILES));
    // El almacén nuevo no arma direcciones ni firma enlaces: entrega los archivos por la API.
    const storage = files.filter((f) => rel(f).startsWith('common/storage/') || rel(f).startsWith('common/files/'));
    expect(storage.filter((f) => /getObjectUrl|getPresignedUrl|getSignedUrl/.test(readFileSync(f, 'utf8'))).map(rel)).toEqual([]);
  });

  it('CP-3362 — toda subida tiene límite de tamaño y todo controlador con subida pasa por el almacén, salvo los pendientes', () => {
    const controllers = files.filter((f) => rel(f).endsWith('.controller.ts'));
    const uploading = controllers.filter((f) => interceptorCalls(readFileSync(f, 'utf8')).length > 0);
    const unlimited = uploading
      .filter((f) => interceptorCalls(readFileSync(f, 'utf8')).some((args) => !/limits\s*:\s*\{[^}]*fileSize/.test(args)))
      .map(rel)
      .sort(byCode);
    expect(unlimited).toEqual(keys(PENDING_UNLIMITED_UPLOADS));
    // Un controlador pasa por el almacén si él o un servicio de su carpeta usa `FileService`.
    const usesStore = (controller: string): boolean =>
      [controller, ...files.filter((f) => f.startsWith(dirname(controller)) && f.endsWith('.service.ts'))].some((f) =>
        /\bFileService\b/.test(readFileSync(f, 'utf8')),
      );
    const bypassing = uploading
      .filter((f) => !usesStore(f))
      .map(rel)
      .sort(byCode);
    expect(bypassing).toEqual(keys(PENDING_UPLOAD_CONTROLLERS));
  });

  it('CP-3403 — el almacenamiento privado (OBJECT_STORAGE) solo lo inyectan el almacén y su módulo: nadie lee objetos salteando la autorización', () => {
    const users = files
      .filter((f) => !rel(f).startsWith('common/storage/') && /\bOBJECT_STORAGE\b/.test(readFileSync(f, 'utf8')))
      .map(rel)
      .sort(byCode);
    // `PublicMediaService` es el único otro lector: copia al bucket público las fotos de propiedades publicadas.
    expect(users).toEqual([
      'common/files/file-access.service.ts',
      'common/files/file.service.ts',
      'common/files/files.module.ts',
      'common/files/public-media.service.ts',
      // La supresión a pedido solo borra objetos (nunca los lee): operations/erase-person*.ts.
      'operations/erase-person.cli.ts',
      'operations/erase-person.ts',
      // Comandos del operador sobre el almacén: recuperación, purga de los originales en claro y nueva envoltura de claves.
      'operations/file-recovery.service.ts',
      'operations/files-purge.service.ts',
      'operations/files-rewrap.service.ts',
    ]);
  });
});
