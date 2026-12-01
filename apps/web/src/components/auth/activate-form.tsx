'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AcceptInvitationFormSchema, type AccessInspection, type AuthResponse } from '@realfy/shared';
import { Link, useRouter } from '@/i18n/navigation';
import { apiClient, setStoredUser } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { ErrorNotice } from '@/components/ui/error-notice';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { useSchemaMessages, useZodForm } from '@/hooks/use-zod-form';
import { PasswordFields } from './password-fields';

const INITIAL = { firstName: '', lastName: '', password: '', confirmPassword: '' };

type Inspection = { state: 'loading' } | { state: 'ready'; data: AccessInspection } | { state: 'failed'; error: unknown };

/**
 * Página común de activación de un enlace de acceso. Lee para quién es el enlace (`/access/inspect`), pide la
 * contraseña (y el nombre) y activa (`/access/complete`), que además abre la sesión. Hoy sirve a la invitación del
 * equipo; el portal del inquilino y del titular usarán la misma pantalla.
 */
export function ActivateForm({ token }: { token: string | null }) {
  const t = useTranslations('auth.activate');
  const router = useRouter();
  const [inspection, setInspection] = useState<Inspection>({ state: 'loading' });
  const { values, set, errors, formError, submitting, submit } = useZodForm({
    schema: AcceptInvitationFormSchema,
    initialValues: INITIAL,
    translate: useSchemaMessages(),
  });

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    void apiClient<AccessInspection>('/access/inspect', { method: 'POST', body: JSON.stringify({ token }) })
      .then((data) => !cancelled && setInspection({ state: 'ready', data }))
      .catch((error: unknown) => !cancelled && setInspection({ state: 'failed', error }));
    return () => {
      cancelled = true;
    };
  }, [token]);

  if (!token) {
    return (
      <div className="space-y-5">
        <h1 className="h1">{t('title')}</h1>
        <ErrorNotice error={null} fallback={t('missingToken')} />
      </div>
    );
  }

  if (inspection.state === 'loading') {
    return (
      <div className="flex items-center gap-3 text-sm text-[var(--color-muted)]" role="status">
        <Spinner className="w-4 h-4" />
        {t('loading')}
      </div>
    );
  }

  if (inspection.state === 'failed') {
    return (
      <div className="space-y-5">
        <h1 className="h1">{t('title')}</h1>
        <ErrorNotice error={inspection.error} fallback={t('error')} />
        <p className="text-sm text-[var(--color-muted)]">{t('askNew')}</p>
      </div>
    );
  }

  const handleSubmit = submit(async (data) => {
    const session = await apiClient<AuthResponse>('/access/complete', {
      method: 'POST',
      body: JSON.stringify({
        token,
        password: data.password,
        firstName: data.firstName,
        lastName: data.lastName,
      }),
    });
    setStoredUser(session.user);
    router.push('/');
  });

  return (
    <div>
      <div className="mb-9">
        <h1 className="h1">{t('title')}</h1>
        <p className="lead mt-3 text-base">
          {t('intro', { agency: inspection.data.agencyName, email: inspection.data.emailMasked })}
        </p>
      </div>
      <form onSubmit={handleSubmit} className="space-y-5" noValidate>
        {formError != null && (
          <ErrorNotice error={formError} fallback={typeof formError === 'string' ? undefined : t('error')} />
        )}
        <FormField label={t('firstName')} error={errors.firstName} required>
          {(c) => (
            <Input {...c} value={values.firstName} onChange={(e) => set('firstName', e.target.value)} autoComplete="given-name" autoFocus />
          )}
        </FormField>
        <FormField label={t('lastName')} error={errors.lastName} required>
          {(c) => (
            <Input {...c} value={values.lastName} onChange={(e) => set('lastName', e.target.value)} autoComplete="family-name" />
          )}
        </FormField>
        <PasswordFields
          password={values.password}
          confirm={values.confirmPassword}
          onPassword={(v) => set('password', v)}
          onConfirm={(v) => set('confirmPassword', v)}
          passwordError={errors.password}
          confirmError={errors.confirmPassword}
          passwordLabel={t('password')}
          confirmLabel={t('confirmPassword')}
        />
        <Button type="submit" size="lg" disabled={submitting} className="w-full mt-2">
          {submitting && <Spinner className="w-4 h-4 text-white" />}
          {submitting ? t('submitting') : t('submit')}
        </Button>
      </form>
      <p className="mt-8 text-sm text-[var(--color-muted)]">
        <Link href="/auth/login" className="link-underline font-medium text-[var(--color-text)]">
          {t('loginLink')}
        </Link>
      </p>
    </div>
  );
}
