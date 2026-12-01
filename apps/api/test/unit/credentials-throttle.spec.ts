import 'reflect-metadata';
import { AccessController } from '../../src/modules/access/access.controller';
import { AuthController } from '../../src/modules/auth/auth.controller';
import { UsersController } from '../../src/modules/users/users.controller';
import { PortalAuthController } from '../../src/modules/portal-auth/portal-auth.controller';
import { CREDENTIALS_THROTTLE, REFRESH_THROTTLE } from '../../src/common/auth/credentials-throttle';

/**
 * El límite de intentos en los endpoints con credenciales no se puede afirmar
 * por HTTP en las pruebas de extremo a extremo: ahí el throttler está apagado a
 * propósito, porque cada caso abre su propia sesión contra el mismo localhost.
 * Se afirma entonces sobre la metadata que deja @Throttle, que es lo que el
 * guard lee en producción.
 */
const THROTTLER_LIMIT = 'THROTTLER:LIMITdefault';
const THROTTLER_TTL = 'THROTTLER:TTLdefault';

function throttleOf(controller: any, method: string) {
  const handler = controller.prototype[method];
  return {
    limit: Reflect.getMetadata(THROTTLER_LIMIT, handler),
    ttl: Reflect.getMetadata(THROTTLER_TTL, handler),
  };
}

describe('Límite de intentos en los endpoints con credenciales', () => {
  it.each([
    ['ingreso del staff', AuthController, 'login'],
    ['registro', AuthController, 'register'],
    ['cambio de contraseña', AuthController, 'changePassword'],
    ['pedido de recupero', AuthController, 'requestPasswordReset'],
    ['confirmación de recupero', AuthController, 'confirmPasswordReset'],
    ['aceptar invitación', UsersController, 'acceptInvitation'],
    ['CP-4032 — ver para quién es un enlace de acceso', AccessController, 'inspect'],
    ['CP-4032 — activar un enlace de acceso', AccessController, 'complete'],
    ['ingreso del portal', PortalAuthController, 'login'],
    ['definir la contraseña del portal', PortalAuthController, 'setPassword'],
  ])('%s: 5 intentos por minuto', (_label, controller, method) => {
    expect(throttleOf(controller, method)).toEqual({ limit: 5, ttl: 60000 });
  });

  it('el refresh de token no lleva el límite estricto', () => {
    // Renovar la sesión no prueba contraseñas: cae en el límite general.
    expect(throttleOf(AuthController, 'refresh').limit).toBeUndefined();
  });

  it('CP-3653 — la renovación de la sesión del portal tiene su propio límite (20 por minuto), más holgado que el de las credenciales', () => {
    expect(REFRESH_THROTTLE).toEqual({ default: { ttl: 60000, limit: 20 } });
    expect(throttleOf(PortalAuthController, 'refresh')).toEqual({ limit: 20, ttl: 60000 });
  });

  it('CP-1670: el ingreso y la definición de contraseña del portal usan el mismo límite que el personal', () => {
    for (const method of ['login', 'setPassword']) {
      expect(throttleOf(PortalAuthController, method)).toEqual({
        limit: CREDENTIALS_THROTTLE.default.limit,
        ttl: CREDENTIALS_THROTTLE.default.ttl,
      });
    }
    expect(throttleOf(PortalAuthController, 'login')).toEqual(throttleOf(AuthController, 'login'));
  });
});
