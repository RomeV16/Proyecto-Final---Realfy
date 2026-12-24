import { describe, expect, it } from 'vitest';
import {
  AdjustmentPeriod,
  AdjustmentType,
  OwnerLedgerEntryType,
  OwnerStatementStatus,
  PersonDocumentKind,
  RendicionStatus,
  TicketStatus,
} from '@realfy/shared';
import es from '@/i18n/messages/es.json';
import en from '@/i18n/messages/en.json';

/** Cada enum que el portal (inquilino y titular) traduce armando la clave con el valor, y dónde busca el texto. */
const TRANSLATED: Array<[string, Record<string, string>]> = [
  ['portal.claims.statuses', TicketStatus],
  ['portal.claims.next', TicketStatus],
  ['portal.documents.kinds', PersonDocumentKind],
  ['ownerAccounts.statuses', OwnerStatementStatus],
  ['ownerAccounts.types', OwnerLedgerEntryType],
  ['renditions.statuses', RendicionStatus],
  ['contracts.adjustmentTypes', AdjustmentType],
  ['contracts.adjustmentPeriods', AdjustmentPeriod],
];

function at(tree: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], tree);
}

describe('CP-4950: ningún valor de un enum queda sin texto en el portal', () => {
  for (const [locale, messages] of [['es', es], ['en', en]] as const) {
    it.each(TRANSLATED)(`${locale}: %s`, (path, values) => {
      const missing = Object.values(values).filter((value) => typeof at(messages, `${path}.${value}`) !== 'string');
      expect(missing).toEqual([]);
    });
  }
});
