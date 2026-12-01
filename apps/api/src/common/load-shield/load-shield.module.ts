import { Global, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { LoadShield, LoadShieldMiddleware } from './load-shield';
import { loadShieldConfig } from './load-shield.config';

@Global()
@Module({
  providers: [{ provide: LoadShield, useFactory: () => new LoadShield(loadShieldConfig(process.env)) }, LoadShieldMiddleware],
  exports: [LoadShield],
})
export class LoadShieldModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(LoadShieldMiddleware).forRoutes('*');
  }
}
