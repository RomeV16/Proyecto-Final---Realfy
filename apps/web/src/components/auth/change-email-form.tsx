'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { StartOwnEmailChangeSchema } from '@realfy/shared';
import { apiClient } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { ErrorNotice } from '@/components/ui/error-notice';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { useSchemaMessages, useZodForm } from '@/hooks/use-zod-form';

const INITIAL = { newEmail: '', currentPassword: '' };

/** Cambio del propio correo: pide la contraseña actual y manda un enlace a la casilla nueva; hasta confirmarlo se sigue entrando con el actual. */
export function ChangeEmailForm() {
  const t = useTranslations('perfil.emailChange');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [cancelError, setCancelError] = useState<unknown>(null);
  const [cancelling, setCancelling] = useState(false);
  const { values, set, setValues, errors, formError, submitting, submit } = useZodForm({
    schema: StartOwnEmailChangeSchema,
    initialValues: INITIAL,
    translate: useSchemaMessages(),
  });

  const handleSubmit = submit(async (data) => {
    setSentTo(null);
    setNotice(null);
    const request = await apiClient<{ newEmail: string }>('/users/me/email-change', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    setValues(INITIAL);
    setSentTo(request?.newEmail ?? data.newEmail);
  });

  async function cancelPending() {
    setSentTo(null);
    setNotice(null);
    setCancelError(null);
    setCancelling(true);
    try {
      const result = await apiClient<{ revoked: number }>('/users/me/email-change/revoke', { method: 'POST' });
      setNotice(result?.revoked ? t('cancelled') : t('nothingPending'));
    } catch (err) {
      setCancelError(err);
    } finally {
      setCancelling(false);
    }
  }

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-6">
      <h2 className="text-base font-semibold text-slate-900">{t('title')}</h2>
      <p className="mt-1 mb-5 text-sm text-slate-500">{t('subtitle')}</p>
      <form onSubmit={handleSubmit} className="space-y-5" noValidate>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FormField label={t('newEmail')} error={errors.newEmail} required>
            {(c) => (
              <Input
                {...c}
                type="email"
                value={values.newEmail}
                onChange={(e) => {
                  set('newEmail', e.target.value);
                  setSentTo(null);
                }}
                autoComplete="off"
                disabled={submitting}
              />
            )}
          </FormField>
          <FormField label={t('currentPassword')} error={errors.currentPassword} required>
            {(c) => (
              <Input
                {...c}
                type="password"
                value={values.currentPassword}
                onChange={(e) => set('currentPassword', e.target.value)}
                autoComplete="current-password"
                disabled={submitting}
              />
            )}
          </FormField>
        </div>
        {formError != null && <ErrorNotice error={formError} fallback={t('error')} />}
        {sentTo && (
          <p role="status" className="text-sm text-emerald-600">
            {t('sent', { email: sentTo })}
          </p>
        )}
        {cancelError != null && <ErrorNotice error={cancelError} fallback={t('error')} />}
        {notice && (
          <p role="status" className="text-sm text-emerald-600">
            {notice}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={submitting || cancelling}>
            {submitting ? t('sending') : t('submit')}
          </Button>
          <Button type="button" variant="ghost" onClick={() => void cancelPending()} disabled={submitting || cancelling}>
            {t('cancel')}
          </Button>
        </div>
      </form>
    </div>
  );
}
