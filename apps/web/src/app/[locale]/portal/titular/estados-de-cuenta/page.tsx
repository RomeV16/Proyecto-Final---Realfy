'use client';

import { useTranslations } from 'next-intl';
import { OwnerPdfListPage } from '@/components/portal/owner-page';
import { useOwnerStatements } from '@/components/portal/portal-owner-data';
import { formatMoney } from '@/lib/format';

/** Estados de cuenta emitidos del titular, con su PDF. */
export default function OwnerStatementsPage() {
  const t = useTranslations();
  return (
    <OwnerPdfListPage
      scope="statements"
      useItems={useOwnerStatements}
      pdfPath={(s) => `/portal/titular/estados-de-cuenta/${s.id}/pdf`}
      fileName={(s) => `estado-de-cuenta-${s.id}.pdf`}
      downloadOptions={{ portal: true, preferServerName: true }}
      plateTone="brand"
      badgeVariant="success"
      subtitleOf={(s) => s.currency}
      statusOf={(s) => t(`ownerAccounts.statuses.${s.status}` as Parameters<typeof t>[0])}
      amountOf={(s) => ({ value: formatMoney(s.closing, s.currency), hint: t('portal.owner.statements.closing') })}
    />
  );
}
