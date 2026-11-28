import { describe, expect, it } from 'vitest';
import { ContractAgreementKind, IndexType, NotificationType } from '@realfy/shared';
import es from '@/i18n/messages/es.json';
import en from '@/i18n/messages/en.json';

type Messages = Record<string, unknown>;

/** Aplana un árbol de mensajes a pares ruta → texto. */
function flatten(node: unknown, prefix = '', out: Record<string, string> = {}): Record<string, string> {
  if (typeof node === 'string') {
    out[prefix] = node;
  } else if (node !== null && typeof node === 'object' && !Array.isArray(node)) {
    for (const [key, value] of Object.entries(node as Messages)) flatten(value, prefix ? `${prefix}.${key}` : key, out);
  }
  return out;
}

const esFlat = flatten(es);
const enFlat = flatten(en);

function at(tree: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((node, part) => (node as Messages | undefined)?.[part], tree);
}

/**
 * Claves cuyo texto es el mismo en español y en inglés. Todas son legítimas:
 * siglas y nombres propios (CUIT, CBU, EPEC, MercadoPago), formatos sin texto
 * (0.00, XX-XXXXXXXX-X, {days} d), y palabras que se escriben igual en los dos
 * idiomas (Total, Subtotal, Portal, Tickets, Factor). Una clave nueva que quede
 * igual en los dos idiomas tiene que sumarse acá con su motivo.
 */
const IDENTICAL_IN_BOTH = new Set<string>([
  'nav.tickets',
  'common.appName',
  'common.currencies.EUR',
  'dashboard.collections.total',
  'dashboard.currency',
  'dashboard.percentSign',
  'dashboard.priorities.daysValue',
  'dashboard.priorities.hoursValue',
  'dashboard.panel.agenda.title',
  'users.roles.Marketing',
  'audit.table.entityId',
  'properties.form.numberPlaceholder',
  'properties.types.Hotel',
  'properties.inventories.inspector',
  'persons.form.cuit',
  'persons.form.cuitPlaceholder',
  'persons.form.cbu',
  'persons.directory.cuit',
  'persons.directory.dni',
  'persons.directory.columns.roles',
  'contracts.card.dateRange',
  'contracts.adjustmentTypes.IPC',
  'contracts.adjustmentTypes.ICL',
  'contracts.adjustmentTypes.CCP',
  'contracts.adjustmentTypes.UVA',
  'contracts.wizard.step3.rentAmountPlaceholder',
  'contracts.wizard.step3.depositPlaceholder',
  'contracts.wizard.step4.amountPlaceholder',
  'contracts.adjustments.col.factor',
  'contracts.adjustments.factor',
  'contracts.closure.metrics.penaltiesValue',
  'contracts.closure.metrics.tickets',
  'contracts.closure.metrics.rendicionesValue',
  'liquidaciones.card.totalAmount',
  'liquidaciones.card.downloadPdf',
  'liquidaciones.lineItems.amountPlaceholder',
  'liquidaciones.provisional',
  'liquidaciones.lineItemTypes.Extra',
  'liquidaciones.totals.subtotal',
  'liquidaciones.totals.total',
  'liquidaciones.payments.amountPlaceholder',
  'liquidaciones.paymentMethods.MercadoPago',
  'liquidaciones.pdf.filename',
  'liquidaciones.table.total',
  'liquidaciones.currency.prefix',
  'liquidaciones.currency.usdPrefix',
  'liquidaciones.currency.format',
  'liquidaciones.dateFormat.monthYear',
  'services.form.amountPlaceholder',
  'services.form.dueDayPlaceholder',
  'services.serviceTypes.Gas',
  'services.serviceTypes.Internet',
  'services.serviceTypes.Municipal',
  'services.card.amount',
  'services.payments.amountPlaceholder',
  'pipeline.table.order',
  'pipeline.staleDaysPlaceholder',
  'leads.sources.WebInquiry',
  'leads.sources.Portal',
  'leads.card.daysAgo',
  'kanban.mobile.stageGroup',
  'interactions.types.WhatsApp',
  'emailTemplates.table.variables',
  'contractTemplates.generateDocument.formatPdf',
  'contractTemplates.generateDocument.formatDocx',
  'invoices.table.cae',
  'invoices.table.pdf',
  'invoices.detail.amount',
  'invoices.detail.cae',
  'invoices.emit.totalAmount',
  'invoices.emit.successCae',
  'invoices.newInvoice.step2.modeManual',
  'invoices.newInvoice.step2.docTipos.CUIT',
  'invoices.newInvoice.step2.docTipos.DNI',
  'invoices.newInvoice.step3.subtotal',
  'invoices.newInvoice.step3.total',
  'invoices.newInvoice.step3.impTotal',
  'invoices.newInvoice.step4.tribId',
  'invoices.newInvoice.preview.total',
  'invoices.fiscal.cert.commonName',
  'invoices.fiscal.issuers.cuit',
  'commissions.fixedAmountPlaceholder',
  'commissions.adminFeePlaceholder',
  'renditions.lineItems.amountPlaceholder',
  'reports.columns.commissionSummary.total',
  'reports.scheduling.formats.excel',
  'reports.scheduling.formats.pdf',
  'tickets.title',
  'tickets.repair.eyebrow',
  'tickets.repair.channels.WhatsApp',
  'tickets.cost.amountPlaceholder',
  'providers.form.cuit',
  'providers.form.cuitPlaceholder',
  'portal.invoices.total',
  'portal.invoices.pdf',
  'import.validation.rowError',
  'import.fields.person.cuit',
  'import.fields.person.cbu',
  'migration.verify.actual',
  'dataQuality.fields.cuit',
  'dataQuality.fields.dni',
  'dataQuality.plan.ticket',
  'dataQuality.plan.personRoleAssignment',
  'adjustments.noIndexMonths',
  'indexData.origin.indec',
  'indexData.origin.bcra',
  'payments.methods.MercadoPago',
  'payments.statement.reference',
  'importBatches.actions.Error',
  'portalPublico.seo.detailTitle',
  'parties.powers.appliesGeneral',
  'parties.bankAccounts.fields.cbu',
  'parties.bankAccounts.fields.alias',
  'propertyServices.providers.aguas-cordobesas',
  'propertyServices.providers.ecogas',
  'propertyServices.providers.epec',
  'propertyServices.providers.muni-cordoba',
  'propertyServices.providers.rentas-cordoba',
  'propertyServices.no',
  'ownerAccounts.detail.title',
  'ownerAccounts.detail.subtotal',
  'followUps.adjustment.types.IPC',
  'followUps.adjustment.types.ICL',
  'followUps.adjustment.types.UVA',
  'fees.columns.total',
  'fees.pay.methods.MercadoPago',
  'fees.detail.base',
  'fees.detail.total',
  'fees.detail.no',
  'fees.create.baseAmount',
  'messaging.channels.WhatsApp',
  'messaging.related.Ticket',
  'messaging.settings.providers.whatsapp',
  'messaging.settings.providers.no',
  'publication.adCopy.portal',
  'sales.deposits.methods.MercadoPago',
  'keys.card.heldBy',
  'collections.channels.WhatsApp',
  'inbox.channels.WhatsApp',
  'inbox.routeChannels.WhatsApp',
  'billDocuments.channels.Portal',
  'billDocuments.providers.aguas-cordobesas',
  'billDocuments.providers.muni-cordoba',
  'billDocuments.providers.rentas-cordoba',
  'billDocuments.providers.epec',
  'billDocuments.providers.ecogas',
  'billDocuments.servicePicker.option',
]);

describe('CP-1550: ningún texto de en.json queda sin traducir', () => {
  it('toda clave con el mismo texto en los dos idiomas está en la lista de las legítimas', () => {
    const untranslated = Object.keys(esFlat)
      .filter((key) => enFlat[key] === esFlat[key] && !IDENTICAL_IN_BOTH.has(key))
      .map((key) => `${key} = ${esFlat[key]}`);
    expect(untranslated, `Sin traducir al inglés:\n${untranslated.join('\n')}`).toEqual([]);
  });

  it('CP-1551: la lista de legítimas no guarda claves que ya se tradujeron o dejaron de existir', () => {
    const stale = [...IDENTICAL_IN_BOTH].filter((key) => !(key in esFlat) || enFlat[key] !== esFlat[key]);
    expect(stale, `Sobran en la lista:\n${stale.join('\n')}`).toEqual([]);
  });
});

/** Posición del `}` que cierra la llave abierta en `start`. */
function closingBrace(text: string, start: number): number {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return i;
  }
  return text.length;
}

/**
 * Variables ICU de un mensaje: `{name}` y `{count, plural, …}` cuentan por el
 * nombre; el texto de cada rama de un plural o un select se recorre aparte.
 */
function placeholders(text: string, names = new Set<string>()): string[] {
  let pos = text.indexOf('{');
  while (pos !== -1) {
    const end = closingBrace(text, pos);
    const [name, kind, ...rest] = text.slice(pos + 1, end).split(',');
    names.add(name.trim());
    if (kind && /plural|select/.test(kind)) {
      const branches = rest.join(',');
      let branch = branches.indexOf('{');
      while (branch !== -1) {
        const close = closingBrace(branches, branch);
        placeholders(branches.slice(branch + 1, close), names);
        branch = branches.indexOf('{', close + 1);
      }
    }
    pos = text.indexOf('{', end + 1);
  }
  return [...names].sort();
}

describe('CP-1552: los dos idiomas usan las mismas variables', () => {
  it('cada mensaje tiene en inglés las mismas variables que en español', () => {
    const different = Object.keys(esFlat)
      .filter((key) => key in enFlat)
      .filter((key) => placeholders(esFlat[key]).join('|') !== placeholders(enFlat[key]).join('|'))
      .map((key) => `${key}: es [${placeholders(esFlat[key])}] en [${placeholders(enFlat[key])}]`);
    expect(different, different.join('\n')).toEqual([]);
  });
});

/**
 * Vocabulario legal que el glosario conserva en español: plantillas de contrato
 * y carta documento.
 */
const LEGAL = /^(contractTemplates\.catalog\.|collections\.letter\.)/;

/** Variantes que el glosario prohíbe en español, con el término que corresponde. */
const FORBIDDEN_ES: Array<[RegExp, string]> = [
  [/\bleads?\b/i, 'interesado'],
  [/\bpipelines?\b/i, 'embudo'],
  [/(?<![\w{-])(?:e-?)?mails?\b/i, 'correo'],
  [/(?<!garantía )\bpropietari[oa]s?\b/i, 'titular o locador'],
  [/\b(?:el|del|al) personal\b/i, 'equipo'],
  [/\bchecklists?\b/i, 'lista de pasos'],
  [/\bkanban\b/i, 'tablero'],
  [/\btours?\b/i, 'tutorial'],
  [/\bfiador(?:es)?\b/i, 'garante'],
  [/\bafip\b/i, 'ARCA'],
  [/\bmultas?\b/i, 'punitorio'],
  [/\bdashboards?\b/i, 'panel'],
  [/condici[óo]n fiscal/i, 'condición frente al IVA'],
  [/\bempleados?\b/i, 'integrante del equipo'],
];

/** Variantes que el glosario prohíbe en inglés. */
const FORBIDDEN_EN: Array<[RegExp, string]> = [
  [/\bprospects?\b/i, 'lead'],
  [/\blandlords?\b/i, 'lessor u owner'],
  [/\bowner statements?\b/i, 'lessor statement'],
  [/\bcontrol panel\b/i, 'dashboard'],
  [/\bcheques?\b/i, 'check'],
  [/\bafip\b/i, 'ARCA'],
  [/\bfunnel\b/i, 'pipeline'],
  [/\bkanban\b/i, 'board'],
  [/\be-mails?\b/i, 'email'],
  [/(?<![\w-])mails?\b(?! piece)/i, 'email'],
  [/\bpersons\b/i, 'people'],
  [/\bbilling conventions?\b/i, 'settlement conventions'],
  [/\bcustomers?\b(?! (?:no\.|number))/i, 'client'],
  [/\brenditions?\b/i, 'remittance'],
  [/\bappraisals?\b|\bappraisers?\b/i, 'valuation / valuer'],
  [/\btutorials?\b/i, 'tour'],
  [/\bstaff\b/i, 'team'],
  [/\bemployees?\b/i, 'team member'],
  [/\barrears\b/i, 'overdue'],
  [/\bvendors?\b/i, 'provider'],
  [/\bpenalt(?:y|ies)\b/i, 'late fee'],
  [/\blessees?\b|\brenters?\b/i, 'tenant'],
  [/\benquir(?:y|ies)\b/i, 'inquiry'],
  [/\bdunning\b/i, 'collections'],
];

function offenders(messages: Record<string, string>, forbidden: Array<[RegExp, string]>): string[] {
  const found: string[] = [];
  for (const [key, text] of Object.entries(messages)) {
    if (LEGAL.test(key)) continue;
    for (const [pattern, use] of forbidden) {
      if (pattern.test(text)) found.push(`${key} = "${text}" (se dice: ${use})`);
    }
  }
  return found;
}

describe('CP-1553: ningún texto usa una variante que el glosario prohíbe', () => {
  it('español', () => {
    const found = offenders(esFlat, FORBIDDEN_ES);
    expect(found, found.join('\n')).toEqual([]);
  });

  it('inglés', () => {
    const found = offenders(enFlat, FORBIDDEN_EN);
    expect(found, found.join('\n')).toEqual([]);
  });

  it('el tratamiento es de vos, nunca de usted ni de tú', () => {
    const found = Object.entries(esFlat)
      .filter(([key]) => !LEGAL.test(key))
      .filter(([, text]) => /\b(?:desea|ingrese|seleccione|puedes|tienes|selecciona)\b/i.test(text))
      .map(([key, text]) => `${key} = "${text}"`);
    expect(found, found.join('\n')).toEqual([]);
  });
});

describe('CP-1554: toda opción de un enum tiene su rótulo en los dos idiomas', () => {
  const cases: Array<[string, string, string[]]> = [
    ['tipos de índice', 'contracts.indexData.indexTypes', Object.values(IndexType)],
    ['tipos de convenio', 'contractRules.kinds', Object.values(ContractAgreementKind)],
    ['tipos de notificación', 'notifications.types', Object.values(NotificationType)],
  ];

  for (const [name, namespace, values] of cases) {
    it(name, () => {
      for (const [locale, tree] of [['es', es], ['en', en]] as const) {
        const missing = values.filter((value) => typeof at(tree, `${namespace}.${value}`) !== 'string');
        expect(missing, `Faltan en ${locale}.json (${namespace}): ${missing.join(', ')}`).toEqual([]);
      }
    });
  }
});
