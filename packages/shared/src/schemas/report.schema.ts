import { z } from 'zod';

// ─── Report Type Enum ───────────────────────────────────

export const ReportType = z.enum([
  'ownerStatement',
  'propertyProfitability',
  'cashFlow',
  'commissionSummary',
  'pipelineAnalytics',
  'morosidad',
]);

// ─── Report Filter Schemas ──────────────────────────────

const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Must be YYYY-MM-DD format');

/** Base filters shared by all report types */
const BaseReportFilterSchema = z.object({
  from: dateString.optional(),
  to: dateString.optional(),
});

/** Owner Statement — ownerId required */
export const OwnerStatementFilterSchema = BaseReportFilterSchema.extend({
  ownerId: z.string().uuid(),
});

/** Property Profitability — propertyId optional */
export const PropertyProfitabilityFilterSchema = BaseReportFilterSchema.extend({
  propertyId: z.string().uuid().optional(),
});

/** Cash Flow — from/to default to current year (handled in service) */
export const CashFlowFilterSchema = BaseReportFilterSchema;

/** Commission Summary — contractId optional */
export const CommissionSummaryFilterSchema = BaseReportFilterSchema.extend({
  contractId: z.string().uuid().optional(),
});

/** Pipeline Analytics — pipelineId optional, date range optional */
export const PipelineAnalyticsFilterSchema = BaseReportFilterSchema.extend({
  pipelineId: z.string().uuid().optional(),
});

/** Morosidad — overdue liquidaciones, optional property/contract scoping */
export const MorosidadFilterSchema = BaseReportFilterSchema.extend({
  propertyId: z.string().uuid().optional(),
  contractId: z.string().uuid().optional(),
});

/** Unified report filter — discriminated by report type in the controller */
export const ReportFilterSchema = BaseReportFilterSchema.extend({
  type: ReportType,
  ownerId: z.string().uuid().optional(),
  propertyId: z.string().uuid().optional(),
  contractId: z.string().uuid().optional(),
  pipelineId: z.string().uuid().optional(),
});

// ─── Report Schedule Schemas ────────────────────────────

export const ReportScheduleFrequency = z.enum(['daily', 'weekly', 'monthly']);

/**
 * Filtros de un envío programado, por tipo de reporte. Un envío recurrente no fija
 * fechas: el reporte toma el rango por defecto cada vez. Lo que cada tipo exige
 * (el locador del estado de cuenta) se valida al programar, no al enviar.
 */
export const ReportScheduleFiltersByType = {
  ownerStatement: z.object({ ownerId: z.string().uuid() }),
  propertyProfitability: z.object({ propertyId: z.string().uuid().optional() }),
  cashFlow: z.object({}),
  commissionSummary: z.object({ contractId: z.string().uuid().optional() }),
  pipelineAnalytics: z.object({ pipelineId: z.string().uuid().optional() }),
  morosidad: z.object({
    propertyId: z.string().uuid().optional(),
    contractId: z.string().uuid().optional(),
  }),
} as const;

/** Filtro de cada tipo que el envío exige para poder generarse. */
export const REPORT_SCHEDULE_REQUIRED_FILTER: Partial<Record<z.infer<typeof ReportType>, 'ownerId'>> = {
  ownerStatement: 'ownerId',
};

export type ReportScheduleType = z.infer<typeof ReportType>;

/** Valida y limpia los filtros de un envío según su tipo; devuelve los problemas por campo. */
export function parseReportScheduleFilters(
  type: ReportScheduleType,
  filters: unknown,
): { ok: true; filters: Record<string, string> } | { ok: false; issues: Array<{ path: string; message: string }> } {
  const result = ReportScheduleFiltersByType[type].safeParse(filters ?? {});
  if (!result.success) {
    return {
      ok: false,
      issues: result.error.issues.map((issue) => ({
        path: issue.path.join('.') || 'filters',
        message: issue.message,
      })),
    };
  }
  return { ok: true, filters: result.data as Record<string, string> };
}

export const CreateReportScheduleSchema = z
  .object({
    reportType: ReportType,
    frequency: ReportScheduleFrequency,
    recipients: z.array(z.string().email()).min(1),
    filters: z.record(z.any()).optional(),
    format: z.enum(['excel', 'pdf']).default('excel'),
  })
  .superRefine((value, ctx) => {
    const parsed = parseReportScheduleFilters(value.reportType, value.filters);
    if (!parsed.ok) {
      for (const issue of parsed.issues) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['filters', issue.path], message: issue.message });
      }
    }
  });

export const UpdateReportScheduleSchema = z.object({
  reportType: ReportType.optional(),
  frequency: ReportScheduleFrequency.optional(),
  recipients: z.array(z.string().email()).min(1).optional(),
  filters: z.record(z.any()).optional(),
  format: z.enum(['excel', 'pdf']).optional(),
  isActive: z.boolean().optional(),
});
