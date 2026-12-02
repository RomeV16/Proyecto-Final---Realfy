import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { PortalAuthService } from './portal-auth.service';
import { PortalAuthController } from './portal-auth.controller';
import { PortalPasswordResetService } from './portal-password-reset.service';
import { AccessLinksModule } from '../../common/access/access-links.module';
import { PortalJwtStrategy } from '../../common/auth/portal-jwt.strategy';
import { resolveJwtSecret } from '../../common/auth/jwt-secret';

@Module({
  imports: [
    AccessLinksModule,
    PassportModule.register({ defaultStrategy: 'portal-jwt' }),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) => ({
        secret: resolveJwtSecret(configService),
        signOptions: {
          expiresIn: configService.get<string>('JWT_ACCESS_EXPIRY', '15m') as any,
        },
      }),
      inject: [ConfigService],
    }),
  ],
  controllers: [PortalAuthController],
  providers: [PortalAuthService, PortalPasswordResetService, PortalJwtStrategy],
  exports: [PortalAuthService, JwtModule],
})
export class PortalAuthModule {}
