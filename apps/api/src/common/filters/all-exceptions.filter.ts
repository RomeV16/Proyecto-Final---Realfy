import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
  NotFoundException,
  UnauthorizedException,
  ForbiddenException,
  BadRequestException,
  PayloadTooLargeException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { ClsService } from 'nestjs-cls';
import { VALIDATION_MESSAGE } from '../validation/zod';

/** Prisma error codes we handle explicitly. */
const PRISMA_UNIQUE_VIOLATION = 'P2002';
const PRISMA_NOT_FOUND = 'P2025';
const PRISMA_FOREIGN_KEY_VIOLATION = 'P2003';
const PRISMA_WRITE_CONFLICT = 'P2034';

/**
 * Interbloqueo (40P01) o tiempo de espera de un bloqueo (55P03, lock timeout): dos operaciones sobre lo mismo se
 * cruzaron y Postgres abortó una. No es un error del servidor: quien llama puede repetir el pedido.
 */
function isLockConflict(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  if ((err as { code?: unknown }).code === PRISMA_WRITE_CONFLICT) return true;
  const text = String((err as { message?: unknown }).message ?? '');
  return /40P01|55P03|deadlock detected|could not obtain lock|lock timeout/i.test(text);
}

/** Shape returned on every error. */
export interface ErrorResponseBody {
  statusCode: number;
  message: string | string[];
  error?: string;
  errorCode?: string;
  correlationId?: string;
  timestamp: string;
  /** Contexto que agregó el servicio, p. ej. `validTransitions`. */
  [key: string]: unknown;
}

function isPrismaError(err: unknown): err is { code: string; message: string } {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    typeof (err as any).code === 'string'
  );
}

const INVALID_INPUT_ERRORS = new Set(['ZodError', 'PrismaClientValidationError']);

function isInvalidInputError(err: unknown): boolean {
  return err instanceof Error && INVALID_INPUT_ERRORS.has(err.name);
}

/**
 * Códigos del dominio: MAYUSCULAS_CON_GUION_BAJO. Cuando la excepción se
 * construye con un string, Nest rellena `error` con el motivo HTTP ("Not Found"),
 * que no es un código y no debe pisar al genérico.
 */
const DOMAIN_ERROR_CODE = /^[A-Z][A-Z0-9_]*$/;

/**
 * Los servicios lanzan `new XException({ error: 'EMAIL_EXISTS', message: '...' })`
 * y el frontend ramifica sobre ese código. El filtro lo respeta en lugar de
 * reemplazarlo por el genérico del status HTTP.
 */
/** Campos del envoltorio: los pone el filtro, no el servicio que lanzó. */
const ENVELOPE_FIELDS = new Set([
  'statusCode',
  'message',
  'error',
  'errorCode',
  'correlationId',
  'timestamp',
]);

/**
 * Varios servicios adjuntan contexto útil al error — `validTransitions` en las
 * máquinas de estado, por ejemplo. El envoltorio se uniforma, pero ese detalle
 * se conserva. Sólo para excepciones HTTP, que son las que el código lanza a
 * propósito: un error inesperado sigue saliendo sin nada adentro.
 */
function domainDetails(exception: unknown): Record<string, unknown> {
  if (!(exception instanceof HttpException)) return {};
  const resp = exception.getResponse();
  if (typeof resp !== 'object' || resp === null) return {};

  return Object.fromEntries(
    Object.entries(resp as Record<string, unknown>).filter(
      ([key]) => !ENVELOPE_FIELDS.has(key),
    ),
  );
}

function domainErrorCode(exception: unknown): string | undefined {
  if (!(exception instanceof HttpException)) return undefined;
  const resp = exception.getResponse();
  if (typeof resp === 'object' && resp !== null && 'error' in resp) {
    const code = (resp as { error?: unknown }).error;
    if (typeof code === 'string' && DOMAIN_ERROR_CODE.test(code)) return code;
  }
  return undefined;
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  constructor(private readonly cls?: ClsService) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();

    const correlationId =
      (res.getHeader('x-request-id') as string) ||
      (req.headers['x-request-id'] as string) ||
      this.cls?.get?.('correlationId');

    const tenantId = this.cls?.get?.('tenantId');
    const userId = this.cls?.get?.('userId');

    const resolved = this.resolve(exception);
    const { statusCode, message } = resolved;
    const errorCode = domainErrorCode(exception) ?? resolved.errorCode;

    const body: ErrorResponseBody = {
      ...domainDetails(exception),
      statusCode,
      message,
      // `error` es el nombre que ya consumen los clientes; `errorCode` es el de
      // la forma documentada. Se responden los dos con el mismo valor.
      ...(errorCode ? { error: errorCode, errorCode } : {}),
      ...(correlationId ? { correlationId } : {}),
      timestamp: new Date().toISOString(),
    };

    this.logger.error(
      `[${req.method}] ${req.url} → ${statusCode} | correlationId=${correlationId} tenantId=${tenantId} userId=${userId} | ${JSON.stringify(message)}`,
      exception instanceof Error ? exception.stack : String(exception),
    );

    res.status(statusCode).json(body);
  }

  private resolve(exception: unknown): {
    statusCode: number;
    message: string | string[];
    errorCode?: string;
  } {
    // --- class-validator / NestJS HttpExceptions ---
    if (exception instanceof BadRequestException) {
      const resp = exception.getResponse() as any;
      const message =
        typeof resp === 'object' && resp !== null && Array.isArray(resp.message)
          ? (resp.message as string[])
          : exception.message;
      return { statusCode: HttpStatus.BAD_REQUEST, message, errorCode: 'VALIDATION_ERROR' };
    }

    if (exception instanceof UnauthorizedException) {
      return { statusCode: HttpStatus.UNAUTHORIZED, message: exception.message, errorCode: 'UNAUTHORIZED' };
    }

    if (exception instanceof ForbiddenException) {
      return { statusCode: HttpStatus.FORBIDDEN, message: exception.message, errorCode: 'FORBIDDEN' };
    }

    if (exception instanceof NotFoundException) {
      return { statusCode: HttpStatus.NOT_FOUND, message: exception.message, errorCode: 'NOT_FOUND' };
    }

    // El límite de tamaño de una subida (multer) llega sin código: se le da el de los archivos demasiado grandes.
    if (exception instanceof PayloadTooLargeException) {
      return { statusCode: HttpStatus.PAYLOAD_TOO_LARGE, message: exception.message, errorCode: 'FILE_TOO_LARGE' };
    }

    if (exception instanceof HttpException) {
      const resp = exception.getResponse();
      const message =
        typeof resp === 'object' && resp !== null && 'message' in resp
          ? (resp as any).message
          : exception.message;
      return { statusCode: exception.getStatus(), message };
    }

    if (isLockConflict(exception)) {
      return {
        statusCode: HttpStatus.CONFLICT,
        message: 'Otra operación está modificando lo mismo en este momento. Esperá unos segundos e intentá de nuevo.',
        errorCode: 'LOCK_CONFLICT',
      };
    }

    // --- Prisma errors ---
    if (isPrismaError(exception)) {
      if (exception.code === PRISMA_UNIQUE_VIOLATION) {
        return { statusCode: HttpStatus.CONFLICT, message: 'Ya existe un registro con esos datos.', errorCode: 'CONFLICT' };
      }
      if (exception.code === PRISMA_FOREIGN_KEY_VIOLATION) {
        return {
          statusCode: HttpStatus.CONFLICT,
          message: 'No se puede completar la operación: el registro está relacionado con otros datos o referencia a uno que ya no existe.',
          errorCode: 'FOREIGN_KEY_CONFLICT',
        };
      }
      if (exception.code === PRISMA_NOT_FOUND) {
        return { statusCode: HttpStatus.NOT_FOUND, message: 'El registro ya no existe.', errorCode: 'NOT_FOUND' };
      }
    }

    // Un dato que no pasó la validación (un esquema Zod sin envolver) o que
    // Prisma rechaza antes de consultar (una fecha inexistente, un número de
    // página que no es número, un valor fuera del enum) es un error de quien
    // llama: se responde 400, no 500.
    if (isInvalidInputError(exception)) {
      return { statusCode: HttpStatus.BAD_REQUEST, message: VALIDATION_MESSAGE, errorCode: 'VALIDATION_ERROR' };
    }

    // --- Unknown / internal errors — never leak stack or internal details ---
    return {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: 'El servidor tuvo un problema. Intentá de nuevo en unos minutos.',
      errorCode: 'INTERNAL_ERROR',
    };
  }
}
