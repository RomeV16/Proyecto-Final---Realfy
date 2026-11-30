import 'reflect-metadata';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { RequestMethod } from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { byCode } from '../../src/common/compare';
import { IS_PUBLIC_KEY } from '../../src/common/auth/public.decorator';
import {
  NOT_PERSON_DATA_KEY,
  READ_RESOURCE_KEY,
  UNMASKED_READS_KEY,
} from '../../src/common/read-policy/read-resource.decorator';

/**
 * Recorrido de las rutas de la API para las pruebas que barren todo lo que un rol puede leer. Los roles de cada ruta
 * salen del registro `test/unit/fixtures/route-roles.golden.json` (el mismo que controla `role-groups.spec.ts`): una
 * ruta nueva entra sola al barrido con los roles con que se registró.
 */

const API_ROOT = join(__dirname, '../..');
const GOLDEN = join(API_ROOT, 'test/unit/fixtures/route-roles.golden.json');

export interface SweptRoute {
  /** Clave del registro de roles: `src/modules/...controller.ts#Clase.método`. */
  key: string;
  method: string;
  /** Ruta con el prefijo `/api` y los parámetros como `:nombre`. */
  path: string;
  /** Roles del registro; `null` = cualquier usuario autenticado. */
  roles: string[] | null;
  isPublic: boolean;
  /** Ruta del portal del inquilino (la protege `PortalAuthGuard`, no el token del personal). */
  portal: boolean;
  /** Motivo de `@UnmaskedReads`, si la ruta entrega documentos o cuentas por diseño. */
  unmaskedReason: string | null;
  /** Recurso de `@ReadResource` de la ruta o de su controlador. */
  readResource: string | null;
  /** La ruta o su controlador declara con `@NotPersonData` que sus claves sensibles no son de una persona. */
  notPersonData: boolean;
}

function controllerFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...controllerFiles(full));
    else if (entry.endsWith('.controller.ts')) out.push(full);
  }
  return out;
}

const asList = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : [String(v ?? '')]);

function joinPath(...parts: string[]): string {
  const joined = parts
    .flatMap((p) => p.split('/'))
    .filter((p) => p.length > 0)
    .join('/');
  return `/${joined}`;
}

/** Todas las rutas de los controladores, con su verbo, su camino y los roles del registro. */
export function discoverRoutes(): SweptRoute[] {
  const golden = JSON.parse(readFileSync(GOLDEN, 'utf8')) as Record<string, string[] | null>;
  const out: SweptRoute[] = [];
  for (const file of controllerFiles(join(API_ROOT, 'src/modules')).sort(byCode)) {
    const rel = file.slice(API_ROOT.length + 1);
    const mod = require(file) as Record<string, unknown>;
    for (const exp of Object.values(mod)) {
      if (typeof exp !== 'function' || !exp.prototype) continue;
      const classPath = Reflect.getMetadata(PATH_METADATA, exp);
      if (classPath === undefined) continue;
      const classPublic = Reflect.getMetadata(IS_PUBLIC_KEY, exp) === true;
      const classGuards = (Reflect.getMetadata(GUARDS_METADATA, exp) ?? []) as Array<{ name?: string }>;
      for (const name of Object.getOwnPropertyNames(exp.prototype)) {
        const handler = (exp.prototype as Record<string, unknown>)[name];
        if (name === 'constructor' || typeof handler !== 'function') continue;
        const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
        if (method === undefined) continue;
        const key = `${rel}#${exp.name}.${name}`;
        if (!(key in golden)) {
          throw new Error(`La ruta ${key} no está en el registro de roles: regenerá route-roles.golden.json`);
        }
        const guards = [...classGuards, ...((Reflect.getMetadata(GUARDS_METADATA, handler) ?? []) as Array<{ name?: string }>)];
        for (const cp of asList(classPath)) {
          for (const hp of asList(Reflect.getMetadata(PATH_METADATA, handler))) {
            out.push({
              key,
              method: RequestMethod[method],
              path: joinPath('api', cp, hp),
              roles: golden[key],
              isPublic: classPublic || Reflect.getMetadata(IS_PUBLIC_KEY, handler) === true,
              portal: guards.some((g) => g?.name === 'PortalAuthGuard'),
              unmaskedReason:
                (Reflect.getMetadata(UNMASKED_READS_KEY, handler) as string | undefined) ??
                (Reflect.getMetadata(UNMASKED_READS_KEY, exp) as string | undefined) ??
                null,
              readResource:
                (Reflect.getMetadata(READ_RESOURCE_KEY, handler) as string | undefined) ??
                (Reflect.getMetadata(READ_RESOURCE_KEY, exp) as string | undefined) ??
                null,
              notPersonData:
                Reflect.getMetadata(NOT_PERSON_DATA_KEY, handler) === true || Reflect.getMetadata(NOT_PERSON_DATA_KEY, exp) === true,
            });
          }
        }
      }
    }
  }
  return out;
}

/** Si el rol alcanza la ruta según el registro (`null` = cualquier usuario del personal). */
export function roleReaches(route: SweptRoute, role: string): boolean {
  return route.roles === null || route.roles.includes(role);
}

/**
 * Caminos concretos de una ruta: cada `:parámetro` se reemplaza por los valores candidatos. Se buscan primero por el
 * nombre del parámetro, después por el segmento que lo precede (`/persons/:id` → `persons`) y, si no hay ninguno,
 * se prueban todos los identificadores conocidos. Se corta en `limit` combinaciones.
 */
export function concretePaths(
  path: string,
  byParam: Record<string, string[]>,
  bySegment: Record<string, string[]>,
  fallback: string[],
  limit = 40,
): string[] {
  const parts = path.split('/');
  let acc: string[] = [''];
  for (let i = 1; i < parts.length; i++) {
    const part = parts[i];
    let values: string[];
    if (part.startsWith(':')) {
      const name = part.slice(1);
      const segment = parts[i - 1];
      values = byParam[name] ?? bySegment[segment] ?? fallback;
    } else {
      values = [part];
    }
    const next: string[] = [];
    for (const prefix of acc) for (const v of values) next.push(`${prefix}/${v}`);
    acc = next.slice(0, limit);
  }
  return acc;
}

/** Contenido de las entradas de un ZIP (XLSX, DOCX) unido como texto, sin las etiquetas XML. */
export function zipText(buf: Buffer): string {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) return '';
  const count = buf.readUInt16LE(eocd + 10);
  let offset = buf.readUInt32LE(eocd + 16);
  const parts: string[] = [];
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(offset) !== 0x02014b50) break;
    const method = buf.readUInt16LE(offset + 10);
    const compressed = buf.readUInt32LE(offset + 20);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const local = buf.readUInt32LE(offset + 42);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + compressed);
    const raw = method === 8 ? inflateRawSync(data) : data;
    parts.push(raw.toString('utf8').replace(/<[^>]+>/g, ''));
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return parts.join('\n');
}

/** Texto de una respuesta cualquiera: JSON, CSV, PDF de prueba o libro/documento comprimido. */
export function responseText(body: Buffer): string {
  if (body.length >= 4 && body.readUInt32LE(0) === 0x04034b50) return zipText(body);
  return body.toString('utf8');
}

/** Todo el texto de una definición de documento de pdfmake (las funciones, como el pie de página, se saltean). */
export function pdfDefinitionText(node: unknown, out: string[] = []): string[] {
  if (typeof node === 'string') out.push(node);
  else if (typeof node === 'number') out.push(String(node));
  else if (Array.isArray(node)) for (const n of node) pdfDefinitionText(n, out);
  else if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      if (key === 'image' || key === 'svg' || key === 'qr') continue;
      pdfDefinitionText(value, out);
    }
  }
  return out;
}
