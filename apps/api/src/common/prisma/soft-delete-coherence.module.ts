import { Module } from '@nestjs/common';
import { SoftDeleteCoherenceService } from './soft-delete-coherence';

/**
 * La reparación de la eliminación lógica al arrancar la API (escribe). Vive aparte de `PrismaModule`
 * para que solo la registre la aplicación: un comando de operación que importa módulos con la base no
 * la arrastra.
 */
@Module({ providers: [SoftDeleteCoherenceService] })
export class SoftDeleteCoherenceModule {}
