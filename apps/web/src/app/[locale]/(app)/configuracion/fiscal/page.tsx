'use client';

import { Suspense } from 'react';
import { FiscalSettings } from '@/components/invoices/fiscal/fiscal-settings';

export default function FiscalSettingsPage() {
  // La pestaña y el período del aviso del Libro IVA salen de la dirección: `useSearchParams` pide un `Suspense`.
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center h-64" role="status" aria-busy="true">
          <div className="animate-spin w-8 h-8 border-2 border-brand-500 border-t-transparent rounded-full" />
        </div>
      }
    >
      <FiscalSettings />
    </Suspense>
  );
}
