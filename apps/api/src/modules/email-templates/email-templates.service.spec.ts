import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { EmailTemplatesService } from './email-templates.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { CommonEmailService } from '../../common/email/common-email.service';

function createMockPrismaService() {
  return {
    client: {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 't1' }]),
      emailTemplate: {
        create: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
      },
      lead: { findFirst: jest.fn() },
      propertyOperation: { findFirst: jest.fn() },
      leadInteraction: { create: jest.fn() },
      $transaction: jest.fn(),
    },
  } as unknown as PrismaService;
}

function createMockTenantContext() {
  return {
    getTenantId: jest.fn(),
    getUserId: jest.fn(),
    getUserRoles: jest.fn().mockReturnValue(['Admin']),
    hasAnyRole: jest.fn(function (this: any, allowed: readonly string[]) {
      return this.getUserRoles().some((r: string) => allowed.includes(r));
    }),
  } as unknown as TenantContextService;
}

function createMockEmailService() {
  return {
    isConfigured: jest.fn().mockReturnValue(true),
    send: jest.fn(),
  } as unknown as CommonEmailService;
}

describe('EmailTemplatesService', () => {
  let service: EmailTemplatesService;
  let prisma: ReturnType<typeof createMockPrismaService>;
  let tenantContext: ReturnType<typeof createMockTenantContext>;
  let emailService: ReturnType<typeof createMockEmailService>;

  const TENANT_ID = 'tenant-abc';

  beforeEach(() => {
    prisma = createMockPrismaService();
    tenantContext = createMockTenantContext();
    emailService = createMockEmailService();
    (tenantContext.getTenantId as jest.Mock).mockReturnValue(TENANT_ID);
    service = new EmailTemplatesService(
      prisma as any,
      tenantContext as any,
      emailService as any,
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('create', () => {
    it('auto-extracts variables from subject and body when none provided', async () => {
      (prisma.client.emailTemplate.create as jest.Mock).mockImplementation(
        ({ data }: any) => Promise.resolve({ id: 't1', ...data }),
      );

      const result: any = await service.create({
        name: 'Bienvenida',
        subject: 'Hola {{nombre}}',
        body: 'Estimado {{nombre}}, su propiedad {{propiedad}} espera.',
      });

      expect(result.variables).toEqual(['nombre', 'propiedad']);
      expect(prisma.client.emailTemplate.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ tenantId: TENANT_ID }),
        }),
      );
    });

    it('throws a validation error for invalid input', async () => {
      await expect(service.create({ name: '' })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('maps a P2002 unique violation to a friendly error', async () => {
      (prisma.client.emailTemplate.create as jest.Mock).mockRejectedValue({
        code: 'P2002',
      });

      await expect(
        service.create({
          name: 'Dup',
          subject: 'S',
          body: 'B',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('findAll', () => {
    it('returns a paginated envelope', async () => {
      (prisma.client.emailTemplate.findMany as jest.Mock).mockResolvedValue([
        { id: 't1' },
      ]);
      (prisma.client.emailTemplate.count as jest.Mock).mockResolvedValue(1);

      const result = await service.findAll({ page: 1, limit: 20 });

      expect(result).toEqual({
        items: [{ id: 't1' }],
        total: 1,
        page: 1,
        limit: 20,
        totalPages: 1,
      });
    });

    it('CP-2179 — quien solo envía (Ventas) recibe únicamente las plantillas activas', async () => {
      (tenantContext.getUserRoles as jest.Mock).mockReturnValue(['Ventas']);
      (prisma.client.emailTemplate.findMany as jest.Mock).mockResolvedValue([]);
      (prisma.client.emailTemplate.count as jest.Mock).mockResolvedValue(0);

      await service.findAll({ isActive: 'false' });

      const call = (prisma.client.emailTemplate.findMany as jest.Mock).mock.calls[0][0];
      expect(call.where.isActive).toBe(true);
    });

    it('Marketing y la gestión pueden pedir también las inactivas', async () => {
      (tenantContext.getUserRoles as jest.Mock).mockReturnValue(['Marketing']);
      (prisma.client.emailTemplate.findMany as jest.Mock).mockResolvedValue([]);
      (prisma.client.emailTemplate.count as jest.Mock).mockResolvedValue(0);

      await service.findAll({ isActive: 'false' });

      const call = (prisma.client.emailTemplate.findMany as jest.Mock).mock.calls[0][0];
      expect(call.where.isActive).toBe(false);
    });

    it('builds a search OR filter when search is provided', async () => {
      (prisma.client.emailTemplate.findMany as jest.Mock).mockResolvedValue([]);
      (prisma.client.emailTemplate.count as jest.Mock).mockResolvedValue(0);

      await service.findAll({ search: 'bienvenida' });

      const call = (prisma.client.emailTemplate.findMany as jest.Mock).mock
        .calls[0][0];
      // Los ids salen de la búsqueda sin acentos sobre nombre y asunto.
      expect(call.where.id).toEqual({ in: ['t1'] });
    });
  });

  describe('findOne', () => {
    it('throws NotFound when the template is missing', async () => {
      (prisma.client.emailTemplate.findFirst as jest.Mock).mockResolvedValue(
        null,
      );

      await expect(service.findOne('missing')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('update', () => {
    it('recomputes variables when the body changes', async () => {
      (prisma.client.emailTemplate.findFirst as jest.Mock).mockResolvedValue({
        id: 't1',
        subject: 'Hola',
        body: 'Original',
      });
      (prisma.client.emailTemplate.update as jest.Mock).mockImplementation(
        ({ data }: any) => Promise.resolve({ id: 't1', ...data }),
      );

      const result: any = await service.update('t1', {
        body: 'Hola {{cliente}}',
      });

      expect(result.variables).toEqual(['cliente']);
    });
  });

  describe('remove', () => {
    it('marca la plantilla como eliminada con el usuario, sin borrarla (ADR-0020)', async () => {
      (prisma.client.emailTemplate.findFirst as jest.Mock).mockResolvedValue({
        id: 't1',
        name: 'X',
        tenantId: TENANT_ID,
      });
      (tenantContext.getUserId as jest.Mock).mockReturnValue('user-1');
      (prisma.client.emailTemplate.update as jest.Mock).mockResolvedValue({});

      const result = await service.remove('t1');

      expect(result).toEqual({ deleted: true });
      expect(prisma.client.emailTemplate.update).toHaveBeenCalledWith({
        where: { id: 't1' },
        data: { deletedAt: expect.any(Date), deletedById: 'user-1' },
      });
      expect(prisma.client.emailTemplate.delete).not.toHaveBeenCalled();
    });
  });

  describe('preview', () => {
    it('renders subject and body with the supplied variables', async () => {
      const result = await service.preview('t1', {
        subject: 'Hola {{nombre}}',
        body: 'Bienvenido {{nombre}}',
        variables: { nombre: 'Ana' },
      });

      expect(result.subject).toBe('Hola Ana');
      expect(result.body).toBe('Bienvenido Ana');
    });
  });

  describe('sendEmail', () => {
    const LEAD_ID = '11111111-1111-4111-8111-111111111111';
    const TEMPLATE_ID = '22222222-2222-4222-8222-222222222222';
    const body = (to = 'ana@correo.test') => ({ templateId: TEMPLATE_ID, leadId: LEAD_ID, to });

    beforeEach(() => {
      (tenantContext.getUserId as jest.Mock).mockReturnValue('user-1');
      (prisma.client.emailTemplate.findFirst as jest.Mock).mockResolvedValue({
        id: TEMPLATE_ID,
        name: 'Seguimiento',
        subject: 'Hola {{nombre}}',
        body: '<p>Hola</p>',
        isActive: true,
      });
      (prisma.client.lead.findFirst as jest.Mock).mockResolvedValue({
        id: LEAD_ID,
        person: { firstName: 'Ana', lastName: 'Pérez', email: 'ana@correo.test' },
        property: null,
        pipeline: { name: 'Embudo' },
        currentStage: { name: 'Consulta' },
        assignedToUser: null,
      });
    });

    it('CP-2180 — con el envío apagado en el servidor responde 409 MESSAGING_OFF y no registra una interacción', async () => {
      (emailService.send as jest.Mock).mockResolvedValue({ status: 'skipped', reason: 'MESSAGING_OFF' });

      const err = await service.sendEmail(LEAD_ID, body()).catch((e) => e);

      expect(err).toBeInstanceOf(ConflictException);
      expect(err.getResponse()).toMatchObject({ error: 'MESSAGING_OFF' });
      expect(prisma.client.$transaction).not.toHaveBeenCalled();
    });

    it('una dirección fuera de la lista permitida se informa aparte', async () => {
      (emailService.send as jest.Mock).mockResolvedValue({ status: 'skipped', reason: 'NOT_IN_ALLOWLIST' });

      const err = await service.sendEmail(LEAD_ID, body()).catch((e) => e);

      expect(err.getResponse()).toMatchObject({ error: 'MESSAGING_NOT_ALLOWED' });
    });

    it('un rechazo del proveedor es EMAIL_SEND_FAILED', async () => {
      (emailService.send as jest.Mock).mockResolvedValue({ status: 'failed', error: 'boom' });

      const err = await service.sendEmail(LEAD_ID, body()).catch((e) => e);

      expect(err).toBeInstanceOf(BadRequestException);
      expect(err.getResponse()).toMatchObject({ error: 'EMAIL_SEND_FAILED' });
    });

    it('CP-2222 — una plantilla inactiva no se usa para enviar aunque se la nombre por id', async () => {
      (prisma.client.emailTemplate.findFirst as jest.Mock).mockResolvedValue({
        id: TEMPLATE_ID,
        name: 'Vieja',
        subject: 'Hola',
        body: '<p>Hola</p>',
        isActive: false,
      });

      const err = await service.sendEmail(LEAD_ID, body()).catch((e) => e);

      expect(err).toBeInstanceOf(BadRequestException);
      expect(err.getResponse()).toMatchObject({ error: 'TEMPLATE_INACTIVE' });
      expect(emailService.send).not.toHaveBeenCalled();
    });

    it('CP-2222 — Ventas elige la plantilla y completa variables pero no reemplaza el asunto ni el cuerpo', async () => {
      (tenantContext.getUserRoles as jest.Mock).mockReturnValue(['Ventas']);

      for (const override of [{ body: '<script>alert(1)</script>' }, { subject: 'Otro asunto' }]) {
        const err = await service.sendEmail(LEAD_ID, { ...body(), ...override }).catch((e) => e);
        expect(err).toBeInstanceOf(ForbiddenException);
        expect(err.getResponse()).toMatchObject({ error: 'TEMPLATE_OVERRIDE_FORBIDDEN' });
      }
      expect(emailService.send).not.toHaveBeenCalled();
    });

    it('Marketing sí puede reemplazar el cuerpo, y Ventas completar variables', async () => {
      (emailService.send as jest.Mock).mockResolvedValue({ status: 'sent', id: 'r-2' });
      (prisma.client.$transaction as jest.Mock).mockImplementation(async (fn: any) =>
        fn({ leadInteraction: { create: jest.fn().mockResolvedValue({ id: 'i-2' }) }, lead: { update: jest.fn() } }),
      );
      (tenantContext.getUserRoles as jest.Mock).mockReturnValue(['Marketing']);
      await expect(service.sendEmail(LEAD_ID, { ...body(), body: '<p>Propio</p>' })).resolves.toBeDefined();
      (tenantContext.getUserRoles as jest.Mock).mockReturnValue(['Ventas']);
      await expect(service.sendEmail(LEAD_ID, { ...body(), variables: { precio: '100' } })).resolves.toBeDefined();
    });

    it('CP-2214 — el destinatario tiene que ser el correo del interesado', async () => {
      const err = await service.sendEmail(LEAD_ID, body('otra@correo.test')).catch((e) => e);

      expect(err).toBeInstanceOf(BadRequestException);
      expect(err.getResponse()).toMatchObject({ error: 'RECIPIENT_NOT_LEAD_EMAIL' });
      expect(emailService.send).not.toHaveBeenCalled();
    });

    it('si salió, registra la interacción y actualiza el último contacto', async () => {
      (emailService.send as jest.Mock).mockResolvedValue({ status: 'sent', id: 'r-1' });
      (prisma.client.$transaction as jest.Mock).mockImplementation(async (fn: any) =>
        fn({
          leadInteraction: { create: jest.fn().mockResolvedValue({ id: 'i-1' }) },
          lead: { update: jest.fn() },
        }),
      );

      const result: any = await service.sendEmail(LEAD_ID, body('ANA@correo.test'));

      expect(result).toBeDefined();
      expect(prisma.client.$transaction).toHaveBeenCalledTimes(1);
    });
  });
});
