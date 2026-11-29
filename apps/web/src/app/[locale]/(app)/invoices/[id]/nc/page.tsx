'use client';

import { useParams } from 'next/navigation';
import { NcInvoiceForm } from '@/components/invoices/nc-invoice/nc-invoice-form';
import { ActionGate } from '@/components/ui/action-gate';

export default function NcInvoicePage() {
  const params = useParams();
  const id = params.id as string;
  return (
    <ActionGate action="invoices.emit">
      <NcInvoiceForm originalInvoiceId={id} />
    </ActionGate>
  );
}
