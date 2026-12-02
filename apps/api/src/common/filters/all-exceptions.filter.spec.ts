import { ArgumentsHost, ServiceUnavailableException, BadRequestException, PayloadTooLargeException, ConflictException, NotFoundException, UnauthorizedException, ForbiddenException } from '@nestjs/common';
import { AllExceptionsFilter, ErrorResponseBody } from './all-exceptions.filter';
import { TenantIsolationError } from '../tenant/tenant-isolation.error';

/** Build a minimal mock ArgumentsHost for HTTP context. */
function buildHost(method = 'GET', url = '/api/test'): {
  host: ArgumentsHost;
  json: jest.Mock;
  status: jest.Mock;
  getHeader: jest.Mock;
  setHeader: jest.Mock;
} {
  const json = jest.fn();
  const setHeader = jest.fn();
  const getHeader = jest.fn().mockReturnValue(undefined);
  const status = jest.fn().mockReturnValue({ json });

  const host = {
    switchToHttp: () => ({
      getRequest: () => ({
        method,
        url,
        headers: {},
      }),
      getResponse: () => ({
        status,
        getHeader,
        setHeader,
      }),
    }),
  } as unknown as ArgumentsHost;

  return { host, json, status, getHeader, setHeader };
}

describe('AllExceptionsFilter', () => {
  let filter: AllExceptionsFilter;

  beforeEach(() => {
    filter = new AllExceptionsFilter();
  });

  it('CP-4097 — un 503 con retryAfterSeconds lo informa en Retry-After y conserva el código del dominio', () => {
    const { host, status, json, setHeader } = buildHost('POST', '/api/liquidaciones/x/payments');
    filter.catch(new ServiceUnavailableException({ error: 'PAYMENT_BUSY', retryAfterSeconds: 2, message: 'busy' }), host);

    expect(status).toHaveBeenCalledWith(503);
    expect(setHeader).toHaveBeenCalledWith('Retry-After', '2');
    expect(json.mock.calls[0][0]).toMatchObject({ error: 'PAYMENT_BUSY', errorCode: 'PAYMENT_BUSY', retryAfterSeconds: 2 });
  });

  it('maps NotFoundException → 404 with errorCode NOT_FOUND and correlationId shape', () => {
    const { host, status, json } = buildHost('GET', '/api/properties/unknown-id');
    filter.catch(new NotFoundException('Property not found'), host);

    expect(status).toHaveBeenCalledWith(404);
    const body: ErrorResponseBody = json.mock.calls[0][0];
    expect(body.statusCode).toBe(404);
    expect(body.errorCode).toBe('NOT_FOUND');
    expect(body.message).toContain('Property not found');
    expect(body.timestamp).toBeDefined();
  });

  it('maps BadRequestException with validation messages → 400 with array message', () => {
    const { host, status, json } = buildHost('POST', '/api/persons');
    const err = new BadRequestException({ message: ['name must be a string', 'email must be an email'] });
    filter.catch(err, host);

    expect(status).toHaveBeenCalledWith(400);
    const body: ErrorResponseBody = json.mock.calls[0][0];
    expect(body.statusCode).toBe(400);
    expect(body.errorCode).toBe('VALIDATION_ERROR');
    expect(Array.isArray(body.message)).toBe(true);
    expect(body.message).toContain('name must be a string');
  });

  it('CP-2455 — el límite de tamaño de una subida (413 de multer) sale con el código FILE_TOO_LARGE', () => {
    const { host, status, json } = buildHost('POST', '/api/properties/p/media');
    filter.catch(new PayloadTooLargeException('File too large'), host);
    expect(status).toHaveBeenCalledWith(413);
    expect(json.mock.calls[0][0]).toMatchObject({ statusCode: 413, errorCode: 'FILE_TOO_LARGE', error: 'FILE_TOO_LARGE' });
  });

  it('CP-2455 — un tipo de archivo no permitido conserva su propio código', () => {
    const { host, json } = buildHost('POST', '/api/properties/p/media');
    filter.catch(new BadRequestException({ error: 'FILE_TYPE_NOT_ALLOWED', message: 'Only image files are allowed' }), host);
    expect(json.mock.calls[0][0]).toMatchObject({ statusCode: 400, errorCode: 'FILE_TYPE_NOT_ALLOWED' });
  });

  it('maps UnauthorizedException → 401', () => {
    const { host, status, json } = buildHost();
    filter.catch(new UnauthorizedException('Invalid token'), host);

    expect(status).toHaveBeenCalledWith(401);
    const body: ErrorResponseBody = json.mock.calls[0][0];
    expect(body.errorCode).toBe('UNAUTHORIZED');
  });

  it('maps ForbiddenException → 403', () => {
    const { host, status, json } = buildHost();
    filter.catch(new ForbiddenException(), host);

    expect(status).toHaveBeenCalledWith(403);
    const body: ErrorResponseBody = json.mock.calls[0][0];
    expect(body.errorCode).toBe('FORBIDDEN');
  });

  it('maps Prisma P2002 → 409 CONFLICT', () => {
    const { host, status, json } = buildHost('POST', '/api/users');
    const prismaErr = Object.assign(new Error('unique'), { code: 'P2002' });
    filter.catch(prismaErr, host);

    expect(status).toHaveBeenCalledWith(409);
    const body: ErrorResponseBody = json.mock.calls[0][0];
    expect(body.errorCode).toBe('CONFLICT');
  });

  it('CP-1479 — maps Prisma P2003 (foreign key) → 409 FOREIGN_KEY_CONFLICT instead of a generic 500', () => {
    const { host, status, json } = buildHost('DELETE', '/api/persons/1');
    const prismaErr = Object.assign(new Error('Foreign key constraint failed'), { code: 'P2003' });
    filter.catch(prismaErr, host);

    expect(status).toHaveBeenCalledWith(409);
    const body: ErrorResponseBody = json.mock.calls[0][0];
    expect(body.errorCode).toBe('FOREIGN_KEY_CONFLICT');
    expect(body.message).not.toContain('Foreign key');
  });

  it('maps Prisma P2025 → 404 NOT_FOUND', () => {
    const { host, status, json } = buildHost('DELETE', '/api/users/gone');
    const prismaErr = Object.assign(new Error('not found'), { code: 'P2025' });
    filter.catch(prismaErr, host);

    expect(status).toHaveBeenCalledWith(404);
    const body: ErrorResponseBody = json.mock.calls[0][0];
    expect(body.errorCode).toBe('NOT_FOUND');
  });

  it.each([
    ['un interbloqueo de Postgres', Object.assign(new Error('Raw query failed. Code: `40P01`. Message: `deadlock detected`'), { code: 'P2010' })],
    ['un tiempo de espera de bloqueo', Object.assign(new Error('Raw query failed. Code: `55P03`. Message: `canceling statement due to lock timeout`'), { code: 'P2010' })],
    ['un conflicto de escritura de Prisma', Object.assign(new Error('Transaction failed due to a write conflict or a deadlock'), { code: 'P2034' })],
  ])('CP-2465 — %s se responde 409 LOCK_CONFLICT, nunca 500', (_name, err) => {
    const { host, status, json } = buildHost('POST', '/api/contracts');
    filter.catch(err, host);

    expect(status).toHaveBeenCalledWith(409);
    const body: ErrorResponseBody = json.mock.calls[0][0];
    expect(body.errorCode).toBe('LOCK_CONFLICT');
  });

  it('maps unknown errors → 500 with sanitized message (no stack leak)', () => {
    const { host, status, json } = buildHost();
    filter.catch(new Error('DB_PASSWORD=secret internal crash'), host);

    expect(status).toHaveBeenCalledWith(500);
    const body: ErrorResponseBody = json.mock.calls[0][0];
    expect(body.statusCode).toBe(500);
    expect(body.errorCode).toBe('INTERNAL_ERROR');
    // Must NOT leak internal details
    expect(body.message).not.toContain('DB_PASSWORD');
    expect(body.message).not.toContain('secret');
  });

  it('keeps the domain error code the service threw, under both field names', () => {
    const { host, status, json } = buildHost('POST', '/api/auth/register');
    filter.catch(
      new ConflictException({
        error: 'EMAIL_EXISTS',
        message: 'An account with this email already exists',
      }),
      host,
    );

    expect(status).toHaveBeenCalledWith(409);
    const body: ErrorResponseBody = json.mock.calls[0][0];
    expect(body.error).toBe('EMAIL_EXISTS');
    expect(body.errorCode).toBe('EMAIL_EXISTS');
    expect(body.message).toBe('An account with this email already exists');
  });

  it('keeps the domain error code even when the status maps to a generic one', () => {
    const { host, json } = buildHost('GET', '/api/public/desconocida');
    filter.catch(
      new NotFoundException({
        error: 'TENANT_NOT_FOUND',
        message: 'Inmobiliaria not found',
      }),
      host,
    );

    const body: ErrorResponseBody = json.mock.calls[0][0];
    expect(body.errorCode).toBe('TENANT_NOT_FOUND');
  });

  it('keeps the context the service attached to the error', () => {
    const { host, json } = buildHost('POST', '/api/liquidaciones/x/transition');
    filter.catch(
      new BadRequestException({
        error: 'INVALID_TRANSITION',
        message: 'Cannot go from Borrador to Pagada',
        validTransitions: ['Revision', 'Anulada'],
      }),
      host,
    );

    const body: ErrorResponseBody = json.mock.calls[0][0];
    expect(body.errorCode).toBe('INVALID_TRANSITION');
    expect(body.validTransitions).toEqual(['Revision', 'Anulada']);
  });

  it('un dato que Prisma rechaza antes de consultar (fecha inexistente, página que no es número) es un 400 en castellano', () => {
    const { host, status, json } = buildHost('GET', '/api/reports/cashFlow?from=2026-13-01');
    const err = Object.assign(new Error('Invalid value for argument `gte`: Provided Date object is invalid.'), {
      name: 'PrismaClientValidationError',
    });
    filter.catch(err, host);

    expect(status).toHaveBeenCalledWith(400);
    const body: ErrorResponseBody = json.mock.calls[0][0];
    expect(body.errorCode).toBe('VALIDATION_ERROR');
    expect(body.message).toBe('Revisá los datos: hay campos incompletos o con un formato incorrecto.');
  });

  it('un esquema Zod que falla sin envolver también es un 400 y no un 500', () => {
    const { host, status, json } = buildHost('GET', '/api/notifications?page=x');
    filter.catch(Object.assign(new Error('[{"path":["page"]}]'), { name: 'ZodError' }), host);

    expect(status).toHaveBeenCalledWith(400);
    expect((json.mock.calls[0][0] as ErrorResponseBody).message).not.toContain('page');
  });

  it('los mensajes genéricos salen en castellano', () => {
    const duplicado = buildHost('POST', '/api/persons');
    filter.catch(Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }), duplicado.host);
    expect(duplicado.json.mock.calls[0][0].message).toBe('Ya existe un registro con esos datos.');

    const inesperado = buildHost();
    filter.catch(new Error('boom'), inesperado.host);
    expect(inesperado.json.mock.calls[0][0].message).toBe(
      'El servidor tuvo un problema. Intentá de nuevo en unos minutos.',
    );
  });

  it('does not attach any context to an unexpected error', () => {
    const { host, json } = buildHost();
    filter.catch(Object.assign(new Error('boom'), { query: 'SELECT secret' }), host);

    const body: ErrorResponseBody = json.mock.calls[0][0];
    expect(body.query).toBeUndefined();
  });

  it('maps a tenant isolation violation → 500 without naming the model or the operation', () => {
    const { host, status, json } = buildHost('GET', '/api/liquidaciones');
    filter.catch(new TenantIsolationError('Liquidacion', 'findMany'), host);

    expect(status).toHaveBeenCalledWith(500);
    const body: ErrorResponseBody = json.mock.calls[0][0];
    expect(body.errorCode).toBe('INTERNAL_ERROR');
    expect(body.message).not.toContain('Liquidacion');
    expect(body.message).not.toContain('findMany');
  });

  it('includes correlationId from response header when present', () => {
    const { host, status, json, getHeader } = buildHost();
    getHeader.mockReturnValue('test-correlation-123');
    filter.catch(new NotFoundException('not found'), host);

    const body: ErrorResponseBody = json.mock.calls[0][0];
    expect(body.correlationId).toBe('test-correlation-123');
  });
});
