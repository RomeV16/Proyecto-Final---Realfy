import {
  Controller,
  Post,
  Patch,
  Body,
  HttpCode,
  HttpStatus,
  Req,
  Res,
  UseGuards,
  BadRequestException,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Throttle } from '@nestjs/throttler';
import { IsEmail, IsString, MinLength } from 'class-validator';
import { SetLocaleSchema } from '@realfy/shared';
import { parseOrThrow } from '../../common/validation/zod';
import { Transform } from 'class-transformer';
import { trimmed } from '../../common/auth/trim-transform';
import { CREDENTIALS_THROTTLE, REFRESH_THROTTLE } from '../../common/auth/credentials-throttle';
import { PortalAuthService } from './portal-auth.service';
import { PortalPasswordResetService } from './portal-password-reset.service';
import { AccessLinksService } from '../../common/access/access-links.service';
import { Public } from '../../common/auth/public.decorator';
import { PortalAuthGuard } from '../../common/auth/portal-auth.guard';
import { assertSameSiteJson } from '../../common/auth/same-site-json';
import {
  PORTAL_REFRESH_COOKIE,
  clearPortalSessionCookies,
  portalCookie,
  setPortalSessionCookies,
} from '../../common/auth/portal-cookies';

/* El ValidationPipe global corre con whitelist + forbidNonWhitelisted: sin
   decoradores toda propiedad se considera no permitida y el request se
   rechaza con 400 antes de llegar al servicio. */
class PortalLoginDto {
  @Transform(trimmed)
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(1)
  password!: string;
}

class PortalSetPasswordDto {
  @IsString()
  @MinLength(1)
  token!: string;

  @IsString()
  @MinLength(8)
  password!: string;
}

@Controller('portal/auth')
export class PortalAuthController {
  constructor(
    private readonly portalAuthService: PortalAuthService,
    private readonly access: AccessLinksService,
    private readonly passwordReset: PortalPasswordResetService,
  ) {}

  /* El ingreso del inquilino también valida credenciales, así que va con el mismo
     límite estricto que el del staff. */
  @Public()
  @Throttle(CREDENTIALS_THROTTLE)
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(@Body() dto: PortalLoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    // Abre una sesión por cookie: no se acepta desde un formulario de otro sitio (CSRF de inicio de sesión).
    assertSameSiteJson(req);
    const { person, tokens } = await this.portalAuthService.login(dto.email, dto.password);
    setPortalSessionCookies(res, tokens);
    return { person };
  }

  @Public()
  @Throttle(REFRESH_THROTTLE)
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    assertSameSiteJson(req);
    // La cookie `HttpOnly` primero; el cuerpo, para quien aún guarda el token (la web anterior, otros clientes).
    // Transición: el canje del token del cuerpo se retira el 2027-03-01 (pasados 7 días del despliegue ya no queda ninguno vivo).
    const body = req.body as { refreshToken?: unknown } | undefined;
    const token = portalCookie(req, PORTAL_REFRESH_COOKIE) ?? (typeof body?.refreshToken === 'string' ? body.refreshToken : undefined);
    if (!token) {
      clearPortalSessionCookies(res);
      throw new UnauthorizedException({ error: 'UNAUTHORIZED', message: 'No refresh token' });
    }
    try {
      setPortalSessionCookies(res, await this.portalAuthService.refreshToken(token));
    } catch (error) {
      // Una renovación rechazada deja la sesión cerrada: las cookies viejas no sirven y el middleware no debe creerles.
      if (error instanceof UnauthorizedException) clearPortalSessionCookies(res);
      throw error;
    }
    return { refreshed: true };
  }

  /* Definir la contraseña con un token de invitación es otro camino de credenciales:
     mismo límite que el ingreso. Alias, por un ciclo, de `POST /access/complete` para los enlaces del portal. */
  @Public()
  @Throttle(CREDENTIALS_THROTTLE)
  @Post('set-password')
  @HttpCode(HttpStatus.OK)
  async setPassword(@Body() dto: PortalSetPasswordDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    assertSameSiteJson(req);
    const done = await this.access.complete({ token: dto.token, password: dto.password }, 'portal');
    if (done.kind !== 'portal') throw new BadRequestException({ error: 'ACCESS_LINK_INVALID', message: 'This link is not valid' });
    if (done.emailVerificationPending) return { emailVerificationPending: true };
    const { person, tokens } = await this.portalAuthService.startSession(done.personId, done.tenantId);
    setPortalSessionCookies(res, tokens);
    return { person };
  }

  /* El pedido público de una contraseña nueva responde siempre 202, exista o no el acceso, y lleva el límite de las
     credenciales: es otro camino que dispara un correo. */
  @Public()
  @Throttle(CREDENTIALS_THROTTLE)
  @Post('password-reset/request')
  @HttpCode(HttpStatus.ACCEPTED)
  async requestPasswordReset(@Body() body: Record<string, unknown>) {
    await this.passwordReset.request(body);
    return { message: 'If the account exists, you will receive an email with instructions' };
  }

  @Public()
  @UseGuards(PortalAuthGuard)
  @Patch('locale')
  @HttpCode(HttpStatus.OK)
  async setLocale(@Req() req: Request, @Body() body: Record<string, unknown>) {
    const user = req.user as { personId: string };
    const { locale } = parseOrThrow(SetLocaleSchema, body, 'Invalid locale');
    return this.portalAuthService.setLocale(user.personId, locale);
  }

  @Public()
  @UseGuards(PortalAuthGuard)
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const user = req.user as { personId: string };
    await this.portalAuthService.logout(user.personId);
    clearPortalSessionCookies(res);
    return { message: 'Logged out successfully' };
  }
}
