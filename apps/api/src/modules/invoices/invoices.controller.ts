import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Query,
  Res,
  Headers,
  StreamableFile,
  HttpCode,
  HttpStatus,
  BadRequestException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Response } from 'express';
import { InvoicesService } from './invoices.service';
import { IssuersService } from './issuers.service';
import { CertificateService } from './certificate.service';
import { FiscalPdfService } from './fiscal-pdf.service';
import { LibroIvaService } from './libro-iva.service';
import { FileAccessService } from '../../common/files/file-access.service';
import { FilesBusyError } from '../../common/files/semaphore';
import { sendOpenedFile } from '../files/send-opened-file';
import { AuditOperation } from '../../common/audit/audit-operation.decorator';
import { ArcaService } from './arca/arca.service';
import { ArcaParamCacheService } from './arca/arca-param-cache.service';
import type { ParamType } from './arca/arca-param-cache.service';
import { parseOrThrow } from '../../common/validation/zod';
import { Roles } from '../../common/auth/roles.decorator';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { ADMIN_ONLY, BILLING_ROLES, BILLING_VIEW_ROLES } from '../../common/auth/role-groups';
import {
  EmitInvoiceDtoSchema,
  EmitNotaCreditoDtoSchema,
  LibroIvaGenerateDtoSchema,
  CertificateEnvironmentDtoSchema,
  voucherTypeInfo,
  IssuerCreateDtoSchema,
  IssuerUpdateDtoSchema,
  PuntoDeVentaCreateDtoSchema,
} from '@realfy/shared';
import { ReadResource, UnmaskedReads } from '../../common/read-policy/read-resource.decorator';
import { FISCAL_DATA_BY_DESIGN } from './fiscal-data';


@Controller('invoices')
export class InvoicesController {
  constructor(
    private readonly invoicesService: InvoicesService,
    private readonly issuersService: IssuersService,
    private readonly certificateService: CertificateService,
    private readonly fiscalPdfService: FiscalPdfService,
    private readonly arcaService: ArcaService,
    private readonly arcaParamCache: ArcaParamCacheService,
    private readonly tenantContext: TenantContextService,
    private readonly libroIva: LibroIvaService,
    private readonly files: FileAccessService,
  ) {}

  // ─── Preview ───────────────────────────────────────────────────────────────

  /**
   * POST /invoices/preview
   * Build the WSFE payload and get next numero WITHOUT calling AFIP for a CAE.
   */
  @Roles(...BILLING_ROLES)
  @ReadResource('invoices')
  @UnmaskedReads(FISCAL_DATA_BY_DESIGN)
  @Post('preview')
  async previewEmit(@Body() body: Record<string, unknown>) {
    // La vista previa recibe el mismo cuerpo que la emisión: el de una nota de crédito se valida como tal.
    const isCreditNote = voucherTypeInfo(Number(body?.['cbteTipo']))?.kind === 'credito';
    const dto = isCreditNote
      ? parseOrThrow(EmitNotaCreditoDtoSchema, body, 'Validation failed')
      : parseOrThrow(EmitInvoiceDtoSchema, body, 'Validation failed');
    return this.invoicesService.previewEmitFromDto(dto);
  }

  // ─── Emit ──────────────────────────────────────────────────────────────────

  /**
   * POST /invoices/emit
   * Emit a comprobante (factura). Idempotent via clientRequestId.
   */
  @Roles(...BILLING_ROLES)
  @ReadResource('invoices')
  @UnmaskedReads(FISCAL_DATA_BY_DESIGN)
  @Post('emit')
  async emitInvoice(@Body() body: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const { comprobante, isIdempotentReplay } = await this.invoicesService.emitFromDto(
      parseOrThrow(EmitInvoiceDtoSchema, body, 'Validation failed'),
    );

    if (isIdempotentReplay) {
      res.setHeader('X-Idempotent-Replay', 'true');
    }

    return comprobante;
  }

  /**
   * POST /invoices/emit-nc
   * Emit a nota de crédito. Requires cbtesAsoc.
   */
  @Roles(...BILLING_ROLES)
  @ReadResource('invoices')
  @UnmaskedReads(FISCAL_DATA_BY_DESIGN)
  @Post('emit-nc')
  async emitNotaCredito(@Body() body: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const { comprobante, isIdempotentReplay } = await this.invoicesService.emitNotaCreditoFromDto(
      parseOrThrow(EmitNotaCreditoDtoSchema, body, 'Validation failed'),
    );

    if (isIdempotentReplay) {
      res.setHeader('X-Idempotent-Replay', 'true');
    }

    return comprobante;
  }

  // ─── List & Detail ─────────────────────────────────────────────────────────

  /**
   * GET /invoices
   * List comprobantes with optional filters + pagination.
   */
  @Roles(...BILLING_VIEW_ROLES)
  @ReadResource('invoices')
  @UnmaskedReads(FISCAL_DATA_BY_DESIGN)
  @Get()
  async findAll(@Query() query: Record<string, any>) {
    return this.invoicesService.findAll(query);
  }

  // ─── Certificate routes (Admin only) ──────────────────────────────────────

  /**
   * GET /invoices/certificate
   * Returns cert metadata — NO private key material.
   */
  @Roles(...ADMIN_ONLY)
  @Get('certificate')
  async getCertificate() {
    return this.certificateService.getCertificateMetadata();
  }

  /**
   * POST /invoices/certificate
   * Upload PEM cert + key. Parses X.509, encrypts, stores.
   */
  @Roles(...ADMIN_ONLY)
  @Post('certificate')
  async uploadCertificate(@Body() body: Record<string, any>) {
    if (!body.certPem || !body.keyPem) {
      throw new UnprocessableEntityException({
        error: 'VALIDATION_ERROR',
        message: 'certPem and keyPem are required',
      });
    }
    // Sin `isProduction` se conserva el ambiente del certificado que se reemplaza. Producción siempre se confirma.
    const isProduction = typeof body.isProduction === 'boolean' ? body.isProduction : undefined;
    this.assertProductionConfirmed(isProduction === true, body.confirmProduction);

    return this.certificateService.uploadCertificate({
      certPem: body.certPem,
      keyPem: body.keyPem,
      isProduction,
    });
  }

  /**
   * PATCH /invoices/certificate/environment
   * Pasa el certificado de homologación a producción o al revés. Solo Admin:
   * en producción los comprobantes son reales y fiscalmente válidos.
   */
  @Roles(...ADMIN_ONLY)
  @AuditOperation('certificate-environment')
  @Patch('certificate/environment')
  async setCertificateEnvironment(@Body() body: Record<string, unknown>) {
    const dto = parseOrThrow(CertificateEnvironmentDtoSchema, body, 'Validation failed');
    this.assertProductionConfirmed(dto.isProduction, dto.confirmProduction);
    return this.certificateService.setEnvironment(dto.isProduction);
  }

  /** Pasar a producción solo se hace a propósito: sin la confirmación explícita se rechaza. */
  private assertProductionConfirmed(isProduction: boolean, confirmed: unknown) {
    if (isProduction && confirmed !== true) {
      throw new BadRequestException({
        error: 'PRODUCTION_CONFIRMATION_REQUIRED',
        message: 'Production vouchers are real and fiscally valid: confirm the change with confirmProduction',
      });
    }
  }

  /**
   * GET /invoices/environment
   * Si se factura en modo simulado y contra qué ambiente: sin datos del certificado.
   */
  @Roles(...BILLING_VIEW_ROLES)
  @Get('environment')
  async getEnvironment() {
    return this.certificateService.getEnvironment();
  }

  /**
   * DELETE /invoices/certificate
   * Refuses if active issuers unless ?force=true.
   */
  @Roles(...ADMIN_ONLY)
  @Delete('certificate')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteCertificate(@Query('force') force?: string) {
    await this.certificateService.deleteCertificate(force === 'true');
  }

  // ─── Libro IVA Ventas ──────────────────────────────────────────────────────

  /** GET /invoices/libro-iva — los libros generados: uno por emisor, período y ambiente, con todas sus versiones. */
  @Roles(...BILLING_ROLES)
  @ReadResource('invoices')
  @UnmaskedReads(FISCAL_DATA_BY_DESIGN)
  @Get('libro-iva')
  async listLibroIva() {
    return this.libroIva.list();
  }

  /**
   * POST /invoices/libro-iva/generate
   * Genera el libro de un mes (AAAA-MM), uno por emisor, como una versión nueva. Regenerar uno ya presentado
   * exige `confirmPresented`.
   */
  @Roles(...BILLING_ROLES)
  @ReadResource('invoices')
  @UnmaskedReads(FISCAL_DATA_BY_DESIGN)
  @Post('libro-iva/generate')
  async generateLibroIva(@Body() body: Record<string, unknown>) {
    return this.libroIva.generate(parseOrThrow(LibroIvaGenerateDtoSchema, body, 'Validation failed'));
  }

  /** POST /invoices/libro-iva/:id/present — marca el libro como presentado; el proceso automático ya no lo regenera. */
  @Roles(...ADMIN_ONLY)
  @ReadResource('invoices')
  @UnmaskedReads(FISCAL_DATA_BY_DESIGN)
  @Post('libro-iva/:id/present')
  async presentLibroIva(@Param('id') id: string) {
    return this.libroIva.present(id);
  }

  /**
   * GET /invoices/libro-iva/:id/download
   * El archivo sale por la API, autenticado; no hay enlace directo al almacenamiento. Un libro guardado en el almacén
   * cifrado lo abre `FileAccessService` (rol, política de lectura, misma inmobiliaria, origen y registro de acceso);
   * uno anterior se lee de su clave, con el mismo rol.
   */
  @Roles(...BILLING_ROLES)
  @ReadResource('invoices')
  @UnmaskedReads(FISCAL_DATA_BY_DESIGN)
  @Get('libro-iva/:id/download')
  async downloadLibroIva(
    @Param('id') id: string,
    @Headers('user-agent') userAgent: string | undefined,
    @Headers('sec-fetch-site') fetchSite: string | undefined,
    @Headers('referer') referer: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const { row, fileId, fileName } = await this.libroIva.locate(id);
    if (fileId) {
      let opened;
      try {
        opened = await this.files.open({
          fileId,
          variant: 'original',
          disposition: 'attachment',
          userAgent: userAgent ?? null,
          fetchSite: fetchSite ?? null,
          referer: referer ?? null,
        });
      } catch (err) {
        if (err instanceof FilesBusyError) res.set('Retry-After', String(err.retryAfterSeconds));
        throw err;
      }
      await this.libroIva.recordDownload(row);
      return sendOpenedFile(res, opened);
    }
    const buffer = await this.libroIva.readLegacy(row);
    await this.libroIva.recordDownload(row);
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Cache-Control': 'no-store',
      'Content-Length': buffer.length,
      'X-Content-Type-Options': 'nosniff',
    });
    return new StreamableFile(buffer);
  }

  // ─── Healthcheck ───────────────────────────────────────────────────────────

  /**
   * GET /invoices/healthcheck
   */
  @Roles(...BILLING_VIEW_ROLES)
  @Get('healthcheck')
  async healthcheck() {
    const tenantId = this.tenantContext.getTenantId() ?? '';
    const arcaStatus = await this.arcaService.healthcheck(tenantId);
    const certMeta = await this.certificateService.getCertificateMetadata();

    return {
      ...arcaStatus,
      // Con ARCA_MOCK=1 nada llega a ARCA, sea cual sea el ambiente del certificado.
      simulated: this.certificateService.simulated(),
      certificate: certMeta
        ? {
            commonName: certMeta.commonName,
            notAfter: certMeta.notAfter,
            daysUntilExpiry: certMeta.daysUntilExpiry,
            // Homologación o producción: lo necesita cualquiera que vea facturas.
            isProduction: certMeta.isProduction,
            // `false`: la clave privada guardada no se puede leer y hay que volver a subir el certificado.
            keyReadable: certMeta.keyReadable,
          }
        : null,
    };
  }

  // ─── Param cache ───────────────────────────────────────────────────────────

  /**
   * GET /invoices/param-cache/:type
   * Proxies ARCA param cache. type ∈ tiposCbte|tiposDoc|tiposIva|condicionIvaReceptor.
   * Optionally accepts ?issuerId= to use a specific issuer for auth; otherwise picks the
   * first active self-issuer for the tenant.
   */
  @Roles(...BILLING_VIEW_ROLES)
  @Get('param-cache/:type')
  async getParamCache(
    @Param('type') type: string,
    @Query('issuerId') issuerId?: string,
  ) {
    const PARAM_TYPE_MAP: Record<string, ParamType> = {
      tiposCbte: 'voucherTypes',
      tiposDoc: 'documentTypes',
      tiposIva: 'aliquotTypes',
      condicionIvaReceptor: 'condicionIvaReceptor',
    };

    const allowed = Object.keys(PARAM_TYPE_MAP);
    if (!allowed.includes(type)) {
      throw new UnprocessableEntityException({
        error: 'INVALID_PARAM_TYPE',
        message: `type must be one of: ${allowed.join(', ')}`,
      });
    }

    const tenantId = this.tenantContext.getTenantId() ?? '';
    const paramType = PARAM_TYPE_MAP[type];

    // Resolve issuer: explicit or first active issuer
    let resolvedIssuerId = issuerId;
    let resolvedCuit: string | undefined;

    if (!resolvedIssuerId) {
      const issuers = await this.issuersService.listIssuers();
      const active = (issuers as any[]).find((i: any) => i.isActive);
      if (active) {
        resolvedIssuerId = active.id;
        resolvedCuit = active.cuit;
      }
    } else {
      const issuers = await this.issuersService.listIssuers();
      const found = (issuers as any[]).find((i: any) => i.id === resolvedIssuerId);
      resolvedCuit = found?.cuit;
    }

    if (!resolvedIssuerId || !resolvedCuit) {
      throw new UnprocessableEntityException({
        error: 'NO_ACTIVE_ISSUER',
        message: 'No active issuer found for this tenant. Create an issuer first.',
      });
    }

    const data = await this.arcaParamCache.get(
      paramType,
      tenantId,
      resolvedIssuerId,
      resolvedCuit,
    );

    return { type, issuerId: resolvedIssuerId, data };
  }

  // ─── Padrón ────────────────────────────────────────────────────────────────

  /**
   * GET /invoices/padron/:cuit
   * AFIP Padrón A5 lookup. Returns null when the CUIT is not in the padrón.
   */
  @Roles(...BILLING_VIEW_ROLES)
  @Get('padron/:cuit')
  async padronLookup(
    @Param('cuit') cuit: string,
    @Query('issuerId') issuerId?: string,
  ) {
    if (!issuerId) {
      throw new UnprocessableEntityException({
        error: 'MISSING_ISSUER_ID',
        message: 'issuerId query param is required for padrón lookup',
      });
    }
    const tenantId = this.tenantContext.getTenantId() ?? '';
    return this.arcaService.padronLookup(tenantId, issuerId, cuit);
  }

  // ─── Issuers ───────────────────────────────────────────────────────────────

  /**
   * GET /invoices/issuers
   * List issuers for tenant.
   */
  @Roles(...BILLING_VIEW_ROLES)
  @ReadResource('invoices')
  @UnmaskedReads(FISCAL_DATA_BY_DESIGN)
  @Get('issuers')
  async listIssuers() {
    return this.issuersService.listIssuers();
  }

  /**
   * POST /invoices/issuers
   * Create issuer. Validates CUIT checksum.
   */
  @Roles(...BILLING_ROLES)
  @ReadResource('invoices')
  @UnmaskedReads(FISCAL_DATA_BY_DESIGN)
  @Post('issuers')
  async createIssuer(@Body() body: Record<string, unknown>) {
    return this.issuersService.createIssuer(parseOrThrow(IssuerCreateDtoSchema, body, 'Validation failed'));
  }

  /**
   * PATCH /invoices/issuers/:id
   * Partial update issuer.
   */
  @Roles(...BILLING_ROLES)
  @ReadResource('invoices')
  @UnmaskedReads(FISCAL_DATA_BY_DESIGN)
  @Patch('issuers/:id')
  async updateIssuer(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.issuersService.updateIssuer(id, parseOrThrow(IssuerUpdateDtoSchema, body, 'Validation failed'));
  }

  /**
   * DELETE /invoices/issuers/:id
   * Soft-delete via isActive=false. Blocked if comprobantes exist.
   */
  @Roles(...BILLING_ROLES)
  @ReadResource('invoices')
  @UnmaskedReads(FISCAL_DATA_BY_DESIGN)
  @Delete('issuers/:id')
  async deleteIssuer(@Param('id') id: string) {
    return this.issuersService.deleteIssuer(id);
  }

  /**
   * POST /invoices/issuers/:id/verify-delegation
   * Calls ArcaService.verifyDelegation.
   */
  @Roles(...BILLING_ROLES)
  @ReadResource('invoices')
  @UnmaskedReads(FISCAL_DATA_BY_DESIGN)
  @Post('issuers/:id/verify-delegation')
  async verifyDelegation(@Param('id') id: string) {
    const tenantId = this.tenantContext.getTenantId() ?? '';
    return this.arcaService.verifyDelegation(tenantId, id);
  }

  /**
   * POST /invoices/issuers/:id/sync-pdv
   * Calls ArcaService.syncPuntosDeVenta.
   */
  @Roles(...BILLING_ROLES)
  @ReadResource('invoices')
  @UnmaskedReads(FISCAL_DATA_BY_DESIGN)
  @Post('issuers/:id/sync-pdv')
  async syncPdv(@Param('id') id: string) {
    const tenantId = this.tenantContext.getTenantId() ?? '';
    return this.arcaService.syncPuntosDeVenta(tenantId, id);
  }

  /**
   * GET /invoices/issuers/:id/pdv
   * List PdV for issuer.
   */
  @Roles(...BILLING_VIEW_ROLES)
  @ReadResource('invoices')
  @UnmaskedReads(FISCAL_DATA_BY_DESIGN)
  @Get('issuers/:id/pdv')
  async listPdv(@Param('id') id: string) {
    return this.issuersService.listPdv(id);
  }

  /**
   * POST /invoices/issuers/:id/pdv
   * Manually add PdV (when AFIP sync fails or for testing).
   */
  @Roles(...BILLING_ROLES)
  @ReadResource('invoices')
  @UnmaskedReads(FISCAL_DATA_BY_DESIGN)
  @Post('issuers/:id/pdv')
  async createPdv(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.issuersService.createPdv(id, parseOrThrow(PuntoDeVentaCreateDtoSchema, body, 'Validation failed'));
  }

  // ─── PdV standalone delete ─────────────────────────────────────────────────

  /**
   * DELETE /invoices/pdv/:id
   * Remove PdV by its own ID.
   */
  @Roles(...BILLING_ROLES)
  @ReadResource('invoices')
  @UnmaskedReads(FISCAL_DATA_BY_DESIGN)
  @Delete('pdv/:id')
  async deletePdv(@Param('id') id: string) {
    return this.issuersService.deletePdv(id);
  }

  // ─── Detail, PDF, Void ────────────────────────────────────────────────────

  /**
   * POST /invoices/:id/void
   * Anula un comprobante con una nota de crédito por lo pendiente. Un reintento con la misma `clientRequestId` devuelve la
   * misma nota con `X-Idempotent-Replay: true`.
   */
  @Roles(...BILLING_ROLES)
  @ReadResource('invoices')
  @UnmaskedReads(FISCAL_DATA_BY_DESIGN)
  @Post(':id/void')
  async voidComprobante(@Param('id') id: string, @Body() body: Record<string, any>, @Res({ passthrough: true }) res: Response) {
    const { comprobante, isIdempotentReplay } = await this.invoicesService.voidVoucher(id, body ?? {});
    if (isIdempotentReplay) res.setHeader('X-Idempotent-Replay', 'true');
    return comprobante;
  }

  /**
   * GET /invoices/:id/pdf
   * Streams fiscal PDF.
   */
  @Roles(...BILLING_VIEW_ROLES)
  @ReadResource('invoices')
  @UnmaskedReads(FISCAL_DATA_BY_DESIGN)
  @Get(':id/pdf')
  async getPdf(@Param('id') id: string, @Res() res: Response) {
    const { buffer, filename } = await this.fiscalPdfService.generatePdfForComprobante(id);

    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
      'Content-Length': buffer.length,
    });

    res.end(buffer);
  }

  /**
   * GET /invoices/:id
   * Comprobante detail including ArcaRequestLog tail.
   */
  @Roles(...BILLING_VIEW_ROLES)
  @ReadResource('invoices')
  @UnmaskedReads(FISCAL_DATA_BY_DESIGN)
  @Get(':id')
  async findOne(@Param('id') id: string) {
    return this.invoicesService.findOneWithLogs(id);
  }

}
