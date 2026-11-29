import { extractTemplateVariables, TEMPLATE_LIST_NAMES } from '@realfy/shared';
import { DEFAULT_TEMPLATES } from './default-templates';

/**
 * Crea las plantillas de contrato predeterminadas de una inmobiliaria nueva dentro de la
 * transacción de quien llama (el registro). Para una inmobiliaria que ya existe, la acción
 * de Configuración usa `ContractTemplatesService.seedDefaults`.
 */
export async function seedDefaultContractTemplates(tx: any, tenantId: string): Promise<void> {
  for (const tmpl of DEFAULT_TEMPLATES) {
    await tx.contractTemplate.create({
      data: {
        tenantId,
        name: tmpl.name,
        contractType: tmpl.contractType as any,
        body: tmpl.body,
        variables: extractTemplateVariables(tmpl.body, { lists: TEMPLATE_LIST_NAMES }),
        isDefault: true,
        isActive: true,
      },
    });
  }
}
