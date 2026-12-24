import {
  Injectable,
  Logger,
  BadRequestException,
  NotFoundException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { idsMatchingText } from '../../common/search/accent-insensitive';
import { PrismaService } from '../../common/prisma/prisma.service';
import { includeDeleted, softDeleteData } from '../../common/prisma/soft-delete';
import { assertNotDeleted } from '../../common/errors/assert-active';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { CommonEmailService } from '../../common/email/common-email.service';
import {
  CreateEmailTemplateSchema,
  UpdateEmailTemplateSchema,
  EmailTemplateFilterSchema,
  PreviewEmailTemplateSchema,
  SendEmailSchema,
  InteractionType,
  personName,
  propertyLabel,
} from '@realfy/shared';
import { renderTemplate, extractVariableNames } from '@realfy/shared';
import { parseOrThrow } from '../../common/validation/zod';
import { MARKETING_ROLES } from '../../common/auth/role-groups';

/**
 * Checks if a Prisma error is a unique constraint violation (P2002).
 */
function isUniqueConstraintError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as any).code === 'P2002'
  );
}

@Injectable()
export class EmailTemplatesService {
  private readonly logger = new Logger(EmailTemplatesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly emailService: CommonEmailService,
  ) {}

  // ─── Create Template ──────────────────────────────────

  async create(body: unknown) {
    const validated: any = parseOrThrow(CreateEmailTemplateSchema, body, 'Invalid email template data');

    const tenantId = this.tenantContext.getTenantId()!;

    // Auto-extract variables from subject + body if not provided
    const variables =
      validated.variables.length > 0
        ? validated.variables
        : [
            ...extractVariableNames(validated.subject),
            ...extractVariableNames(validated.body),
          ].filter((v, i, a) => a.indexOf(v) === i);

    try {
      const template = await this.prisma.client.emailTemplate.create({
        data: {
          tenantId,
          name: validated.name,
          subject: validated.subject,
          body: validated.body,
          variables,
          isActive: validated.isActive,
        },
      });

      this.logger.log('Email template created', {
        templateId: template.id,
        name: template.name,
        tenantId,
      });

      return template;
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new BadRequestException({
          error: 'TEMPLATE_NAME_EXISTS', params: { name: validated.name },
          message: `A template named '${validated.name}' already exists`,
        });
      }
      throw err;
    }
  }

  // ─── List Templates ───────────────────────────────────

  async findAll(query: unknown) {
    const filters: any = parseOrThrow(EmailTemplateFilterSchema, query, 'Invalid filter parameters');

    const where: any = {};

    if (filters.isActive !== undefined) {
      where.isActive = filters.isActive;
    }
    // Quien solo envía (Ventas) lee las plantillas activas; administrar es de Marketing y gestión.
    if (!this.tenantContext.hasAnyRole(MARKETING_ROLES)) {
      where.isActive = true;
    }

    if (filters.search) {
      const tenantId = this.tenantContext.getTenantId();
      where.id = { in: await idsMatchingText(this.prisma.client, tenantId, 'email_templates', ['name', 'subject'], filters.search) };
    }

    const skip = (filters.page - 1) * filters.limit;

    const [items, total] = await Promise.all([
      this.prisma.client.emailTemplate.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: filters.limit,
      }),
      this.prisma.client.emailTemplate.count({ where }),
    ]);

    return {
      items,
      total,
      page: filters.page,
      limit: filters.limit,
      totalPages: Math.ceil(total / filters.limit),
    };
  }

  // ─── Find One Template ────────────────────────────────

  async findOne(id: string) {
    const template = await this.prisma.client.emailTemplate.findFirst({
      where: { id },
    });

    if (!template) {
      throw new NotFoundException({
        error: 'TEMPLATE_NOT_FOUND',
        message: 'Email template not found',
      });
    }

    return template;
  }

  // ─── Update Template ──────────────────────────────────

  async update(id: string, body: unknown) {
    const validated: any = parseOrThrow(UpdateEmailTemplateSchema, body, 'Invalid email template update data');

    // Verify template exists
    const existing = await this.prisma.client.emailTemplate.findFirst({
      where: { id },
    });

    if (!existing) {
      throw new NotFoundException({
        error: 'TEMPLATE_NOT_FOUND',
        message: 'Email template not found',
      });
    }

    // Auto-update variables if subject or body changed and variables not explicitly provided
    if ((validated.subject || validated.body) && !validated.variables) {
      const subject = validated.subject ?? existing.subject;
      const body = validated.body ?? existing.body;
      validated.variables = [
        ...extractVariableNames(subject),
        ...extractVariableNames(body),
      ].filter((v, i, a) => a.indexOf(v) === i);
    }

    try {
      const template = await this.prisma.client.emailTemplate.update({
        where: { id },
        data: validated,
      });

      this.logger.log('Email template updated', {
        templateId: template.id,
        name: template.name,
        tenantId: template.tenantId,
        fieldsUpdated: Object.keys(validated),
      });

      return template;
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new BadRequestException({
          error: 'TEMPLATE_NAME_EXISTS', params: { name: validated.name },
          message: `A template named '${validated.name}' already exists`,
        });
      }
      throw err;
    }
  }

  // ─── Delete Template ──────────────────────────────────

  async remove(id: string) {
    const existing = await this.prisma.client.emailTemplate.findFirst({
      where: { id },
    });

    if (!existing) {
      throw new NotFoundException({
        error: 'TEMPLATE_NOT_FOUND',
        message: 'Email template not found',
      });
    }

    // Eliminación lógica (ADR-0020): deja de listarse y de enviarse, y su nombre queda libre (único parcial).
    await this.prisma.client.emailTemplate.update({
      where: { id },
      data: softDeleteData(this.tenantContext.getUserId()),
    });

    this.logger.log('Email template deleted', {
      templateId: existing.id,
      name: existing.name,
      tenantId: existing.tenantId,
    });

    return { deleted: true };
  }

  // ─── Preview Template ─────────────────────────────────

  async preview(id: string, body: unknown) {
    const validated: any = parseOrThrow(PreviewEmailTemplateSchema, body, 'Invalid preview data');

    const renderedSubject = renderTemplate(validated.subject, validated.variables);
    const renderedBody = renderTemplate(validated.body, validated.variables);

    return {
      subject: renderedSubject,
      body: renderedBody,
      variables: validated.variables,
    };
  }

  // ─── Send Email via Template ──────────────────────────

  async sendEmail(leadId: string, body: unknown) {
    const validated: any = parseOrThrow(SendEmailSchema, body, 'Invalid send email data');

    // Check email service configuration
    if (!this.emailService.isConfigured()) {
      throw new BadRequestException({
        error: 'EMAIL_NOT_CONFIGURED',
        message: 'Email service is not configured. Set RESEND_API_KEY environment variable.',
      });
    }

    // Fetch template
    const template = await this.prisma.client.emailTemplate.findFirst({
      where: { id: validated.templateId },
    });

    if (!template) {
      throw new NotFoundException({
        error: 'TEMPLATE_NOT_FOUND',
        message: 'Email template not found',
      });
    }

    // Una plantilla inactiva no se usa para enviar, aunque se la nombre por id.
    if (!template.isActive) {
      throw new BadRequestException({
        error: 'TEMPLATE_INACTIVE',
        message: 'The email template is inactive',
      });
    }

    // Reemplazar el asunto o el cuerpo es de quien administra las plantillas; Ventas elige la plantilla y completa
    // las variables.
    const canOverride = this.tenantContext.hasAnyRole(MARKETING_ROLES);
    if (!canOverride && (validated.subject !== undefined || validated.body !== undefined)) {
      throw new ForbiddenException({
        error: 'TEMPLATE_OVERRIDE_FORBIDDEN',
        message: 'Only Admin, Gerente and Marketing can replace the subject or the body of a template',
      });
    }

    // Fetch lead with full relations
    const lead = await this.prisma.client.lead.findFirst({
      where: { id: leadId, ...includeDeleted() },
      include: {
        person: true,
        pipeline: true,
        currentStage: true,
        property: true,
        assignedToUser: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
    });

    if (!lead) {
      throw new NotFoundException({
        error: 'LEAD_NOT_FOUND',
        message: 'Lead not found',
      });
    }

    // A un interesado eliminado, o de una persona eliminada, no se le escribe: 409 claro.
    assertNotDeleted(lead, 'lead');
    assertNotDeleted(lead.person, 'person');

    // Verify lead's person has an email
    if (!lead.person.email) {
      throw new BadRequestException({
        error: 'PERSON_NO_EMAIL',
        message: 'The lead\'s contact person has no email address',
      });
    }

    // Build variable map from lead data
    const variableMap: Record<string, string> = {};

    // Person fields
    if (lead.person.firstName) variableMap.nombre = lead.person.firstName;
    if (lead.person.lastName) variableMap.apellido = lead.person.lastName;
    if (lead.person.firstName && lead.person.lastName) {
      variableMap.nombreCompleto = personName(lead.person);
    }
    if (lead.person.email) variableMap.email = lead.person.email;
    if (lead.person.phone) variableMap.telefono = lead.person.phone;

    // Property fields
    if (lead.property) {
      variableMap.propiedad = propertyLabel(lead.property);
      if (lead.property.street && lead.property.number) {
        variableMap.direccion = `${lead.property.street} ${lead.property.number}`;
      }

      // Fetch property operation for precio
      const operation = await this.prisma.client.propertyOperation.findFirst({
        where: { propertyId: lead.property.id },
        orderBy: { createdAt: 'desc' },
      });
      if (operation?.price) {
        variableMap.precio = Number(operation.price).toLocaleString('es-AR', {
          minimumFractionDigits: 2,
        });
      }
    }

    // Pipeline/stage fields
    if (lead.pipeline) variableMap.pipeline = lead.pipeline.name;
    if (lead.currentStage) variableMap.etapa = lead.currentStage.name;

    // Agent fields
    if (lead.assignedToUser) {
      variableMap.agente = personName(lead.assignedToUser);
    }

    // Merge auto-resolved variables with user-provided overrides
    const mergedVariables = { ...variableMap, ...validated.variables };

    // Render template with merged variables (allow subject/body overrides)
    const finalSubject = validated.subject ?? template.subject;
    const finalBody = validated.body ?? template.body;
    const renderedSubject = renderTemplate(finalSubject, mergedVariables);
    const renderedBody = renderTemplate(finalBody, mergedVariables);

    const to = validated.to;
    if (to.trim().toLowerCase() !== lead.person.email.trim().toLowerCase()) {
      throw new BadRequestException({
        error: 'RECIPIENT_NOT_LEAD_EMAIL',
        message: "The recipient must be the lead's contact email",
      });
    }
    const tenantId = this.tenantContext.getTenantId()!;
    const userId = this.tenantContext.getUserId() ?? null;

    // Send email via Resend
    const outcome = await this.emailService.send({
      to,
      subject: renderedSubject,
      html: renderedBody,
    });

    if (outcome.status === 'skipped' && outcome.reason) {
      this.logger.warn('Email held by the messaging mode', { templateId: template.id, leadId, reason: outcome.reason, tenantId });
      throw new ConflictException({
        error: outcome.reason === 'MESSAGING_OFF' ? 'MESSAGING_OFF' : 'MESSAGING_NOT_ALLOWED',
        message:
          outcome.reason === 'MESSAGING_OFF'
            ? 'Messaging is turned off on this server: the email was not sent'
            : 'This address is not in the allowed list of this environment: the email was not sent',
      });
    }

    if (outcome.status !== 'sent') {
      this.logger.error('Email send failed', {
        templateId: template.id,
        leadId,
        to,
        tenantId,
      });
      throw new BadRequestException({
        error: 'EMAIL_SEND_FAILED',
        message: 'Failed to send email. Please try again later.',
      });
    }
    const result = { id: outcome.id };

    // Auto-create Email interaction and update lastContactAt in a transaction
    const [interaction] = await this.prisma.client.$transaction(async (tx: any) => {
      const created = await tx.leadInteraction.create({
        data: {
          tenantId,
          leadId,
          type: InteractionType.Email,
          notes: `Email sent: "${renderedSubject}" to ${to} (template: ${template.name})`,
          contactedBy: userId,
          occurredAt: new Date(),
        },
        include: {
          user: {
            select: { id: true, firstName: true, lastName: true, email: true },
          },
        },
      });

      await tx.lead.update({
        where: { id: leadId },
        data: { lastContactAt: new Date() },
      });

      return [created];
    });

    this.logger.log('Email sent and interaction logged', {
      templateId: template.id,
      leadId,
      to,
      interactionId: interaction.id,
      resendId: result.id,
      tenantId,
    });

    return {
      emailId: result.id,
      interaction,
      renderedSubject,
    };
  }
}
