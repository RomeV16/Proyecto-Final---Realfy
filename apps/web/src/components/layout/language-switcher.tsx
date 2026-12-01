'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useTransition } from 'react';
import { UI_LOCALES, type UiLocale } from '@realfy/shared';
import { usePathname, useRouter } from '@/i18n/navigation';
import { writeLocaleCookie } from '@/lib/locale-preference';
import { cn } from '@/lib/cn';

interface LanguageSwitcherProps {
  /** Guarda la elección en la cuenta. Sin él (pantallas sin sesión) solo queda la cookie del navegador. */
  onSave?: (locale: UiLocale) => Promise<unknown>;
  className?: string;
}

/**
 * Selector de idioma de la interfaz. La elección queda en la cookie del navegador y, con sesión, en la cuenta de la
 * persona; después la pantalla se recarga en el idioma elegido, en la misma ruta.
 */
export function LanguageSwitcher({ onSave, className }: LanguageSwitcherProps) {
  const t = useTranslations('language');
  const active = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();

  async function choose(next: UiLocale) {
    if (next === active || pending) return;
    writeLocaleCookie(next);
    try {
      await onSave?.(next);
    } catch {
      // La cookie ya vale en este navegador: si la cuenta no se pudo actualizar, el idioma se aplica igual.
    }
    startTransition(() => {
      router.replace(pathname, { locale: next });
    });
  }

  return (
    <div role="group" aria-label={t('label')} className={cn('inline-flex items-center gap-1', className)}>
      {UI_LOCALES.map((code) => {
        const selected = code === active;
        return (
          <button
            key={code}
            type="button"
            lang={code}
            aria-pressed={selected}
            aria-label={t(`names.${code}`)}
            disabled={pending}
            onClick={() => void choose(code)}
            className={cn(
              'rounded-md px-2 py-1 text-xs font-semibold uppercase transition-colors',
              selected
                ? 'bg-brand-500 text-white'
                : 'text-[var(--color-muted)] hover:bg-[var(--color-bg)] hover:text-[var(--color-text)]',
            )}
          >
            {code}
          </button>
        );
      })}
    </div>
  );
}
