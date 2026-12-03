import { NestFactory } from '@nestjs/core';
import { ValidationPipe, Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { assertSafeCookieDomain } from './modules/auth/cookie-domain';
import { trustProxyHops } from './common/tenant/trust-proxy';
import { RENT_MAINTENANCE_COMMAND } from './operations/rent-maintenance';
import { rentMaintenanceCli } from './operations/rent-maintenance.cli';
import { PII_BACKFILL_COMMAND, piiBackfillCli } from './operations/pii-backfill.cli';
import { ERASE_PERSON_COMMAND } from './operations/erase-person';
import { erasePersonCli } from './operations/erase-person.cli';
import { FILES_OPS_COMMANDS, filesOpsCli } from './operations/files-ops.cli';
import { ROTATE_KEY_COMMAND, rotateKeyCli } from './operations/key-rotation.cli';

async function bootstrap() {
  assertSafeCookieDomain();

  // rawBody: los webhooks verifican la firma sobre el cuerpo tal como llegó.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });

  app.setGlobalPrefix('api');

  // Los lotes de importación llevan toda la cartera en un solo JSON.
  app.useBodyParser('json', { limit: '25mb' });

  // Detrás del proxy de la plataforma: sin esto req.ip es el del proxy y el
  // límite de peticiones se aplicaría en conjunto a todos los visitantes.
  // TRUST_PROXY_HOPS (1 por defecto) se comprueba como dice docs/despliegue.md.
  app.set('trust proxy', trustProxyHops(process.env));

  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );

  // Security headers — API-only defaults, CSP disabled (frontend is separate origin)
  app.use(helmet({ contentSecurityPolicy: false }));

  // Cookie parser — needed for httpOnly cookie auth

  app.use(require('cookie-parser')());

  // CORS — whitelist frontend origin, allow credentials (cookies)
  const allowedOrigins = process.env.CORS_ORIGINS
    ? process.env.CORS_ORIGINS.split(',').map((o) => o.trim())
    : ['http://localhost:3000'];

  app.enableCors({
    origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
      // Allow requests with no origin (mobile apps, curl, server-to-server)
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(null, false);
      }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  });

  // Graceful shutdown
  app.enableShutdownHooks();

  const port = process.env.PORT || 3001;
  await app.listen(port);
  new Logger('Bootstrap').log(`listening on port ${port}`);
}

// `node dist/main mantenimiento-alquileres …` corre el comando de operación (docs/despliegue.md) en lugar del servidor.
const [command, ...args] = process.argv.slice(2);
if (command === RENT_MAINTENANCE_COMMAND) {
  void rentMaintenanceCli(args).then(
    // Sale después de vaciar la salida: con la salida redirigida a un archivo no se corta el informe.
    (code) => process.stdout.write('', () => process.exit(code)),
    (err: Error) => {
      process.stderr.write(`${err.stack ?? err.message}\n`);
      process.exit(1);
    },
  );
} else if (command === PII_BACKFILL_COMMAND) {
  void piiBackfillCli(args).then(
    (code) => process.stdout.write('', () => process.exit(code)),
    (err: Error) => {
      process.stderr.write(`${err.stack ?? err.message}\n`);
      process.exit(1);
    },
  );
} else if (command === ERASE_PERSON_COMMAND) {
  void erasePersonCli(args).then(
    (code) => process.stdout.write('', () => process.exit(code)),
    (err: Error) => {
      process.stderr.write(`${err.stack ?? err.message}\n`);
      process.exit(1);
    },
  );
} else if (command === ROTATE_KEY_COMMAND) {
  void rotateKeyCli(args).then(
    (code) => process.stdout.write('', () => process.exit(code)),
    (err: Error) => {
      process.stderr.write(`${err.stack ?? err.message}\n`);
      process.exit(1);
    },
  );
} else if (FILES_OPS_COMMANDS.includes(command)) {
  void filesOpsCli(command, args).then(
    (code) => process.stdout.write('', () => process.exit(code)),
    (err: Error) => {
      process.stderr.write(`${err.stack ?? err.message}\n`);
      process.exit(1);
    },
  );
} else {
  void bootstrap();
}
