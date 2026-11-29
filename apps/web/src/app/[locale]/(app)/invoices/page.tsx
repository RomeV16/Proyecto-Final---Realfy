'use client';

import { InvoiceList } from '@/components/invoices/invoice-list';
import { ActionGate } from '@/components/ui/action-gate';
import { ReadGate } from '@/components/ui/read-gate';

export default function InvoiceListPage() {
  return (
    <ActionGate action="invoices.view">
      <ReadGate resource="invoices">
        <InvoiceList />
      </ReadGate>
    </ActionGate>
  );
}
