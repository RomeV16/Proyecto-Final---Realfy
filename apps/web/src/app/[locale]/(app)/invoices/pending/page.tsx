'use client';

import { PendingLessorInvoices } from '@/components/invoices/lessor/pending-lessor-invoices';
import { ActionGate } from '@/components/ui/action-gate';
import { ReadGate } from '@/components/ui/read-gate';

export default function PendingLessorInvoicesPage() {
  return (
    <ActionGate action="lessorInvoicing.view">
      <ReadGate resource="invoices">
        <PendingLessorInvoices />
      </ReadGate>
    </ActionGate>
  );
}
