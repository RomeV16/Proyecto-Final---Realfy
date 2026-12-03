import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { PasswordResetService } from './password-reset.service';
import { JwtStrategy } from '../../common/auth/jwt.strategy';
import { PipelinesModule } from '../pipelines/pipelines.module';
import { AccessLinksModule } from '../../common/access/access-links.module';
import { resolveJwtSecret } from '../../common/auth/jwt-secret';

@Module({
  imports: [
    PassportModule.register({ defaultStrategy: 'jwt' }),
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
    PipelinesModule,
    AccessLinksModule,
  ],
  controllers: [AuthController],
  providers: [AuthService, PasswordResetService, JwtStrategy],
  exports: [AuthService, PasswordResetService, JwtModule],
})
export class AuthModule {}
