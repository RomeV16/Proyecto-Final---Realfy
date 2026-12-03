import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { TenantContextService } from '../tenant/tenant-context.service';
import { createTenantExtension } from '../tenant/prisma-tenant.extension';
import { SOFT_DELETE_MODELS } from './soft-delete';
import { createSoftDeleteExtension } from './soft-delete.extension';
import { createPiiReadExtension } from '../pii/pii-read.extension';
import { createPiiWriteGuardExtension } from '../pii/pii-write-guard.extension';

/**
 * Cliente base: ya lleva la eliminación lógica (ADR-0020), así que el portal
 * público, los procesos programados y el cálculo de índices, que leen con
 * `baseClient`, tampoco ven lo eliminado.
 *
 * bankName/cbu/bankAlias de Person están deprecadas: la fuente única es
 * PersonBankAccount, así que ninguna lectura devuelve las columnas viejas. Las copias cifradas y los índices ciegos de
 * los datos personales (ADR-0027) tampoco salen nunca en una respuesta.
 */
function createPlainClient() {
  return new PrismaClient({
    omit: {
      person: {
        bankName: true,
        cbu: true,
        bankAlias: true,
        searchText: true,
        cuitEnc: true,
        dniEnc: true,
        cuitBidx: true,
        dniBidx: true,
        cuilDniBidx: true,
        identityConflict: true,
        dniShared: true,
      },
      personBankAccount: { cbuEnc: true, aliasEnc: true, holderEnc: true },
      tenant: { piiIndexKeyVersion: true },
      property: { searchText: true },
    },
  });
}
type BaseClient = ReturnType<typeof createPlainClient>;

/**
 * La extensión solo define ganchos `query`, que no cambian los tipos de los
 * modelos ni de los resultados. Por eso el cliente se expone con el tipo del
 * cliente sin extender: los servicios que tipan `baseClient` (o reciben
 * `Pick<PrismaService, 'baseClient'>`) siguen compilando igual.
 */
export function createBaseClient(softDeleteModels: ReadonlySet<string> = SOFT_DELETE_MODELS): BaseClient {
  return createPlainClient()
    .$extends(createPiiReadExtension())
    .$extends(createPiiWriteGuardExtension())
    .$extends(createSoftDeleteExtension({ models: softDeleteModels })) as unknown as BaseClient;
}

/** Cliente de la aplicación: el filtro de inmobiliaria montado sobre el cliente base. */
export function createTenantClient(baseClient: BaseClient, tenantContext: TenantContextService) {
  return baseClient.$extends(createTenantExtension(tenantContext));
}

@Injectable()
export class PrismaService implements OnModuleInit, OnModuleDestroy {
  private readonly _baseClient: BaseClient;
  private readonly _extendedClient: ReturnType<typeof createTenantClient>;

  constructor(private readonly tenantContext: TenantContextService) {
    this._baseClient = createBaseClient();
    this._extendedClient = createTenantClient(this._baseClient, this.tenantContext);
  }

  /** Tenant-filtered client — use for all application queries. */
  get client() {
    return this._extendedClient;
  }

  /**
   * Cliente sin filtro de inmobiliaria — solo para operaciones de sistema que
   * tienen que saltear el aislamiento (procesos programados, resolución de
   * slug). Sigue filtrando lo eliminado.
   * Prefer tenantContext.setBypassTenantFilter(true) + client when possible.
   */
  get baseClient(): BaseClient {
    return this._baseClient;
  }

  async onModuleInit() {
    await this._baseClient.$connect();
  }

  async onModuleDestroy() {
    await this._baseClient.$disconnect();
  }
}
