'use client';

import { useTranslations } from 'next-intl';
import { OwnerPdfListPage } from '@/components/portal/owner-page';
import { useOwnerRenditions } from '@/components/portal/portal-owner-data';
import { formatMoney } from '@/lib/format';

/** Rendiciones anteriores del titular (las que reemplazó el estado de cuenta), con su PDF. */
export default function OwnerRenditionsPage() {
  const t = useTranslations();
  return (
    <OwnerPdfListPage
      scope="renditions"
      useItems={useOwnerRenditions}
      pdfPath={(r) => `/portal/titular/rendiciones/${r.id}/pdf`}
      fileName={(r) => `rendicion-${r.id}.pdf`}
      downloadOptions={{ portal: true }}
      plateTone="neutral"
      badgeVariant="neutral"
      subtitleOf={(r) => r.property?.label}
      statusOf={(r) => t(`renditions.statuses.${r.status}` as Parameters<typeof t>[0])}
      amountOf={(r) => ({ value: formatMoney(r.netDeposit, r.currency), hint: t('portal.owner.renditions.net') })}
    />
  );
}
