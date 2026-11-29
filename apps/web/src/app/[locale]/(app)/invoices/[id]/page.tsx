'use client';

import { useParams } from 'next/navigation';
import { InvoiceDetail } from '@/components/invoices/invoice-detail';
import { ActionGate } from '@/components/ui/action-gate';
import { ReadGate } from '@/components/ui/read-gate';

export default function InvoiceDetailPage() {
  const params = useParams();
  const invoiceId = params.id as string;

  return (
    <ActionGate action="invoices.view">
      <ReadGate resource="invoices">
        <InvoiceDetail invoiceId={invoiceId} />
      </ReadGate>
    </ActionGate>
  );
}
