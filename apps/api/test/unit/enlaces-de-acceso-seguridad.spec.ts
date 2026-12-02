import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ForbiddenException, UnsupportedMediaTypeException } from '@nestjs/common';
import { UsersController } from '../../src/modules/users/users.controller';
import { AccessController } from '../../src/modules/access/access.controller';
import { INVITE_THROTTLE } from '../../src/common/auth/credentials-throttle';
import { assertSameSiteJson } from '../../src/common/auth/same-site-json';

const limitOf = (controller: any, method: string) => ({
  limit: Reflect.getMetadata('THROTTLER:LIMITdefault', controller.prototype[method]),
  ttl: Reflect.getMetadata('THROTTLER:TTLdefault', controller.prototype[method]),
});

describe('Enlaces de acceso: límites y defensas', () => {
  it.each(['invite', 'resendInvitationById', 'invitationLink', 'resendInvitation'])(
    'CP-4127 — UsersController.%s lleva su propio límite (10 por minuto)',
    (method) => {
      expect(INVITE_THROTTLE).toEqual({ default: { ttl: 60000, limit: 10 } });
      expect(limitOf(UsersController, method)).toEqual({ limit: 10, ttl: 60000 });
    },
  );

  describe('CP-4133 — protección contra el CSRF de inicio de sesión en `complete`', () => {
    const req = (headers: Record<string, string>) => ({ headers });
    const ORIGINS = 'https://app.realfy.app,https://demo.realfy.app';

    it('acepta JSON desde el origen propio, desde otro subdominio del mismo sitio y sin Origin (curl, servidor)', () => {
      expect(() => assertSameSiteJson(req({ 'content-type': 'application/json; charset=utf-8', origin: 'https://app.realfy.app', 'sec-fetch-site': 'same-site' }), ORIGINS)).not.toThrow();
      expect(() => assertSameSiteJson(req({ 'content-type': 'application/json' }), ORIGINS)).not.toThrow();
    });

    it('rechaza un formulario (urlencoded, multipart o texto): 415', () => {
      for (const ct of ['application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', 'text/plain', '']) {
        expect(() => assertSameSiteJson(req({ 'content-type': ct }), ORIGINS)).toThrow(UnsupportedMediaTypeException);
      }
    });

    it('rechaza un pedido de otro sitio o de un origen fuera de la lista: 403', () => {
      expect(() => assertSameSiteJson(req({ 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' }), ORIGINS)).toThrow(ForbiddenException);
      expect(() => assertSameSiteJson(req({ 'content-type': 'application/json', origin: 'https://malo.example' }), ORIGINS)).toThrow(ForbiddenException);
    });

    it('`complete` lo aplica antes de crear la cuenta', () => {
      const src = readFileSync(join(__dirname, '../../src/modules/access/access.controller.ts'), 'utf8');
      const complete = src.slice(src.indexOf('async complete('));
      expect(complete.indexOf('assertSameSiteJson(req)')).toBeGreaterThan(-1);
      expect(complete.indexOf('assertSameSiteJson(req)')).toBeLessThan(complete.indexOf('access.complete('));
      expect(AccessController).toBeDefined();
    });
  });
});
