'use client';

import { useTranslations } from 'next-intl';
import { Link, useRouter } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { Reveal } from '@/components/ui/reveal';
import { ProviderForm } from '@/components/providers/provider-form';

export default function ProviderCreatePage() {
  const t = useTranslations('providers');
  const tCommon = useTranslations('common');
  const router = useRouter();

  return (
    <div className="space-y-6 pb-6">
      {/* Header */}
      <div className="flex items-center gap-4">
        <Link
          href={'/providers'}
          className="p-2 rounded-lg text-[var(--color-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-sunken)] transition-colors"
          aria-label={t('backToList')}
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M10.5 19.5 3 12m0 0 7.5-7.5M3 12h18" />
          </svg>
        </Link>
        <h1 className="h1">{t('createTitle')}</h1>
      </div>

      <Reveal>
        <ProviderForm
          mode="create"
          onSaved={(id) => router.push(`/providers/${id}`)}
          cancelSlot={
            <Link href={'/providers'}>
              <Button type="button" variant="secondary">
                {tCommon('cancel')}
              </Button>
            </Link>
          }
        />
      </Reveal>
    </div>
  );
}
