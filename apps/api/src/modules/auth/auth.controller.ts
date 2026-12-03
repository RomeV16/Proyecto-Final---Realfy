import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  HttpCode,
  HttpStatus,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { PasswordResetService } from './password-reset.service';
import { Public } from '../../common/auth/public.decorator';
import { Throttle } from '@nestjs/throttler';
import { CREDENTIALS_THROTTLE } from '../../common/auth/credentials-throttle';
import { IsEmail, IsString, MinLength } from 'class-validator';
import { SetLocaleSchema } from '@realfy/shared';
import { parseOrThrow } from '../../common/validation/zod';
import { Transform } from 'class-transformer';
import { trimmed } from '../../common/auth/trim-transform';

class RegisterDto {
  @Transform(trimmed)
  @IsEmail()
  email!: string;
  @IsString()
  @MinLength(8)
  password!: string;
  @IsString()
  firstName!: string;
  @IsString()
  lastName!: string;
}

class LoginDto {
  @Transform(trimmed)
  @IsEmail()
  email!: string;
  @IsString()
  password!: string;
}

import { COOKIE_DOMAIN, COOKIE_OPTS_ACCESS, COOKIE_OPTS_REFRESH } from './auth-cookies';
import { assertSameSiteJson } from '../../common/auth/same-site-json';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly passwordReset: PasswordResetService,
  ) {}

  @Public()
  @Throttle(CREDENTIALS_THROTTLE)
  @Post('register')
  async register(
    @Body() dto: RegisterDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.register(
      dto.email,
      dto.password,
      dto.firstName,
      dto.lastName,
    );
    // Una cuenta que todavía no probó su correo no abre sesión: sin tokens ni cookies.
    if (result.tokens) {
      res.cookie('access_token', result.tokens.accessToken, COOKIE_OPTS_ACCESS);
      res.cookie('refresh_token', result.tokens.refreshToken, COOKIE_OPTS_REFRESH);
    }
    return result;
  }

  @Public()
  @Throttle(CREDENTIALS_THROTTLE)
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.login(dto.email, dto.password);
    res.cookie('access_token', result.tokens.accessToken, COOKIE_OPTS_ACCESS);
    res.cookie('refresh_token', result.tokens.refreshToken, COOKIE_OPTS_REFRESH);
    return result;
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    // Read refresh token from cookie OR body (backward compat)
    const refreshToken =
      (req.cookies as Record<string, string>)?.refresh_token ||
      req.body?.refreshToken;

    if (!refreshToken) {
      res.status(401).json({ error: 'UNAUTHORIZED', message: 'No refresh token' });
      return;
    }

    const result = await this.authService.refreshToken(refreshToken);
    res.cookie('access_token', result.accessToken, COOKIE_OPTS_ACCESS);
    res.cookie('refresh_token', result.refreshToken, COOKIE_OPTS_REFRESH);
    return { tokens: result };
  }

  @Post('change-password')
  @Throttle(CREDENTIALS_THROTTLE)
  @HttpCode(HttpStatus.NO_CONTENT)
  async changePassword(
    @Req() req: Request,
    @Body() body: Record<string, unknown>,
  ) {
    const user = req.user as { userId: string };
    const keep =
      (req.cookies as Record<string, string> | undefined)?.refresh_token ||
      (typeof req.body?.refreshToken === 'string' ? req.body.refreshToken : undefined);
    await this.authService.changePassword(user.userId, body, keep);
  }

  /** POST /auth/sessions/revoke-others — cierra las demás sesiones de la cuenta y conserva la actual. */
  @Post('sessions/revoke-others')
  @HttpCode(HttpStatus.OK)
  async revokeOtherSessions(@Req() req: Request) {
    assertSameSiteJson(req);
    const user = req.user as { userId: string };
    const keep =
      (req.cookies as Record<string, string> | undefined)?.refresh_token ||
      (typeof req.body?.refreshToken === 'string' ? req.body.refreshToken : undefined);
    return this.authService.revokeOtherSessions(user.userId, keep);
  }

  /**
   * Pedido de recupero por correo. Responde siempre 202, exista o no la
   * cuenta, y si no hay servicio de correo no envía nada.
   */
  @Public()
  @Throttle(CREDENTIALS_THROTTLE)
  @Post('password-reset/request')
  @HttpCode(HttpStatus.ACCEPTED)
  async requestPasswordReset(@Body() body: Record<string, unknown>) {
    await this.passwordReset.requestByEmail(body);
    return { message: 'If the account exists, the instructions were sent' };
  }

  @Public()
  @Throttle(CREDENTIALS_THROTTLE)
  @Post('password-reset/confirm')
  @HttpCode(HttpStatus.NO_CONTENT)
  async confirmPasswordReset(@Body() body: Record<string, unknown>) {
    await this.passwordReset.confirm(body);
  }

  /**
   * GET /auth/me — El usuario de la sesión con sus roles vigentes (`roles`, y el principal en `role`). Los permisos se
   * leen de la base en cada pedido; esto le sirve a la web para mostrar lo que corresponde sin volver a iniciar sesión.
   */
  @Get('me')
  async me(@Req() req: Request) {
    const user = req.user as { userId: string };
    return this.authService.me(user.userId);
  }

  /** Guarda el idioma de la interfaz de la cuenta; la web lo aplica en cualquier dispositivo al ingresar. */
  @Patch('locale')
  @HttpCode(HttpStatus.OK)
  async setLocale(@Req() req: Request, @Body() body: Record<string, unknown>) {
    const user = req.user as { userId: string };
    const { locale } = parseOrThrow(SetLocaleSchema, body, 'Invalid locale');
    return this.authService.setLocale(user.userId, locale);
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const user = req.user as { userId: string };
    await this.authService.logout(user.userId);
    // Clear cookies
    // Con las mismas opciones de dominio con que se crearon: si no, el navegador conserva la cookie de renovación.
    res.clearCookie('access_token', { path: '/', domain: COOKIE_DOMAIN });
    res.clearCookie('refresh_token', { path: '/', domain: COOKIE_DOMAIN });
    return { message: 'Logged out successfully' };
  }
}
