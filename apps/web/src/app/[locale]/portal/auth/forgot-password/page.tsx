'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { PasswordResetRequestSchema } from '@realfy/shared';
import { Link } from '@/i18n/navigation';
import { portalApiClient } from '@/lib/portal-api-client';
import { useDocumentTitle } from '@/lib/use-document-title';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';

/**
 * Pedido de una contraseña nueva del portal. La respuesta es siempre la misma, tenga o no la persona un acceso: así no
 * se averigua qué correos tienen cuenta. El correo, si corresponde, lleva el enlace a `/activar`.
 */
export default function PortalForgotPasswordPage() {
  const t = useTranslations('portal.auth.forgot');
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  useDocumentTitle(t('title'));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const parsed = PasswordResetRequestSchema.safeParse({ email: email.trim() });
    if (!parsed.success) {
      setError(t('emailInvalid'));
      return;
    }
    setLoading(true);
    try {
      await portalApiClient('/portal/auth/password-reset/request', { method: 'POST', body: JSON.stringify(parsed.data) });
      setSent(true);
    } catch {
      setError(t('error'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="min-h-screen flex items-center justify-center bg-[var(--color-bg)] p-4">
      <div className="w-full max-w-sm">
        <div className="text-center mb-8">
          <h1 className="h2">{t('title')}</h1>
          <p className="lead mt-2 text-sm">{t('subtitle')}</p>
        </div>
        {sent ? (
          <div role="status" className="card-lux p-6 text-sm text-[var(--color-text)]">
            {t('sent')}
          </div>
        ) : (
          <form onSubmit={handleSubmit} noValidate className="card-lux p-6 space-y-5">
            {error && (
              <div role="alert" className="bg-[color-mix(in_srgb,var(--color-danger)_10%,transparent)] text-[var(--color-danger)] text-sm rounded-lg px-4 py-3 border border-[color-mix(in_srgb,var(--color-danger)_30%,transparent)]">
                {error}
              </div>
            )}
            <Input
              id="email"
              type="email"
              label={t('email')}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              autoFocus
            />
            <Button type="submit" size="lg" className="w-full" disabled={loading}>
              {loading && <Spinner className="w-4 h-4 text-white" />}
              {loading ? t('submitting') : t('submit')}
            </Button>
          </form>
        )}
        <p className="mt-6 text-center text-sm text-[var(--color-muted)]">
          <Link href="/portal/auth/login" className="link-underline font-medium text-[var(--color-text)]">
            {t('back')}
          </Link>
        </p>
      </div>
    </main>
  );
}
