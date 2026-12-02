import { Body, Controller, HttpCode, HttpStatus, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { Public } from '../../common/auth/public.decorator';
import { CREDENTIALS_THROTTLE } from '../../common/auth/credentials-throttle';
import { setPortalSessionCookies } from '../../common/auth/portal-cookies';
import { assertSameSiteJson } from '../../common/auth/same-site-json';
import { AccessLinksService } from '../../common/access/access-links.service';
import { AuthService } from '../auth/auth.service';
import { PortalAuthService } from '../portal-auth/portal-auth.service';
import { COOKIE_OPTS_ACCESS, COOKIE_OPTS_REFRESH } from '../auth/auth-cookies';

/**
 * Página común de activación (`/activar`): `inspect` dice para quién es el enlace y `complete` lo gasta, crea la cuenta
 * (del equipo o del portal) y abre la sesión. Públicos: el token (256 bits) es el secreto y viaja solo en el cuerpo, nunca en la dirección.
 */
@Controller('access')
export class AccessController {
  constructor(
    private readonly access: AccessLinksService,
    private readonly auth: AuthService,
    private readonly portalAuth: PortalAuthService,
  ) {}

  /** POST /access/inspect {token} — inmobiliaria, correo tapado y si pide nombre. */
  @Public()
  @Throttle(CREDENTIALS_THROTTLE)
  @Post('inspect')
  @HttpCode(HttpStatus.OK)
  async inspect(@Body() body: Record<string, unknown>) {
    return this.access.inspect(body?.token);
  }

  /** POST /access/complete {token, password, firstName, lastName} — activa y abre la sesión (cookies). */
  @Public()
  @Throttle(CREDENTIALS_THROTTLE)
  @Post('complete')
  @HttpCode(HttpStatus.OK)
  async complete(
    @Body() body: Record<string, unknown>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    // Abre una sesión sin credenciales previas: no se acepta desde un formulario de otro sitio (CSRF de inicio de sesión).
    assertSameSiteJson(req);
    // Confirmar un correo nuevo no abre sesión: las del usuario se cerraron y entra con el correo nuevo.
    if (await this.access.isEmailChange(body?.token)) {
      const userAgent = req.headers['user-agent'];
      await this.access.completeEmailChange(body?.token, {
        ipAddress: req.ip ?? null,
        userAgent: typeof userAgent === 'string' ? userAgent.slice(0, 500) : null,
      });
      return { purpose: 'StaffEmailChange', emailChanged: true };
    }
    const done = await this.access.complete(body);
    // Un enlace del portal abre la sesión del portal (otro token, otra respuesta); uno del equipo, la del personal con cookies.
    if (done.kind === 'portal') {
      const { person, tokens } = await this.portalAuth.startSession(done.personId, done.tenantId);
      setPortalSessionCookies(res, tokens);
      return { person };
    }
    const session = await this.auth.startSession(done.user.id);
    res.cookie('access_token', session.tokens.accessToken, COOKIE_OPTS_ACCESS);
    res.cookie('refresh_token', session.tokens.refreshToken, COOKIE_OPTS_REFRESH);
    return session;
  }
}
