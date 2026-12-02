'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  AcceptInvitationFormSchema,
  ActivatePortalFormSchema,
  type AccessInspection,
  type AuthResponse,
  type PortalAuthResponse,
} from '@realfy/shared';
import { Link, useRouter } from '@/i18n/navigation';
import { apiClient, setStoredUser } from '@/lib/api-client';
import { setPortalTokens } from '@/lib/portal-api-client';
import { assignLocation } from '@/lib/hard-navigation';
import { localizedPath } from '@/i18n/locale-path';
import { Button } from '@/components/ui/button';
import { ErrorNotice } from '@/components/ui/error-notice';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { useSchemaMessages, useZodForm } from '@/hooks/use-zod-form';
import { PasswordFields } from './password-fields';

const INITIAL = { firstName: '', lastName: '', password: '', confirmPassword: '' };
const INITIAL_PORTAL = { password: '', confirmPassword: '' };

const isPortal = (purpose: string) => purpose === 'PortalInvitation' || purpose === 'PortalPasswordReset';

type Inspection = { state: 'loading' } | { state: 'ready'; data: AccessInspection } | { state: 'failed'; error: unknown };

/**
 * Página común de activación de un enlace de acceso. Lee para quién es el enlace (`/access/inspect`), pide la
 * contraseña (y el nombre, en la invitación del equipo) y activa (`/access/complete`), que además abre la sesión. Sirve
 * a la invitación del equipo y a la del portal (inquilino, titular o los dos) y a la contraseña nueva del portal.
 */
export function ActivateForm({ token }: { token: string | null }) {
  const t = useTranslations('auth.activate');
  const [inspection, setInspection] = useState<Inspection>({ state: 'loading' });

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

  if (inspection.data.purpose === 'StaffEmailChange') {
    return <ConfirmEmailChange token={token} agency={inspection.data.agencyName} />;
  }

  return isPortal(inspection.data.purpose) ? (
    <PortalActivation token={token} inspection={inspection.data} />
  ) : (
    <StaffActivation token={token} inspection={inspection.data} />
  );
}

function StaffActivation({ token, inspection }: { token: string; inspection: AccessInspection }) {
  const t = useTranslations('auth.activate');
  const router = useRouter();
  const { values, set, errors, formError, submitting, submit } = useZodForm({
    schema: AcceptInvitationFormSchema,
    initialValues: INITIAL,
    translate: useSchemaMessages(),
  });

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
          {t('intro', { agency: inspection.agencyName, email: inspection.emailMasked })}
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

/**
 * Confirmación de un cambio de correo del equipo: no pide contraseña ni abre sesión. Quien tiene el enlace (que llegó a la
 * casilla nueva) lo confirma y después entra con el correo nuevo.
 */
function ConfirmEmailChange({ token, agency }: { token: string; agency: string }) {
  const t = useTranslations('auth.activate.emailChange');
  const [state, setState] = useState<{ status: 'idle' | 'working' | 'done' } | { status: 'failed'; error: unknown }>({ status: 'idle' });

  async function confirm() {
    setState({ status: 'working' });
    try {
      await apiClient('/access/complete', { method: 'POST', body: JSON.stringify({ token }) });
      setState({ status: 'done' });
    } catch (error) {
      setState({ status: 'failed', error });
    }
  }

  const loginLink = (
    <Link href="/auth/login" className="link-underline font-medium text-[var(--color-text)]">
      {t('loginLink')}
    </Link>
  );

  if (state.status === 'done') {
    return (
      <div className="space-y-5">
        <h1 className="h1">{t('doneTitle')}</h1>
        <p role="status" className="lead text-base">
          {t('done')}
        </p>
        <p className="text-sm">{loginLink}</p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="h1">{t('title')}</h1>
        <p className="lead mt-3 text-base">{t('intro', { agency })}</p>
      </div>
      {state.status === 'failed' && <ErrorNotice error={state.error} fallback={t('error')} />}
      <Button type="button" size="lg" className="w-full" disabled={state.status === 'working'} onClick={confirm}>
        {state.status === 'working' && <Spinner className="w-4 h-4 text-white" />}
        {state.status === 'working' ? t('confirming') : t('confirm')}
      </Button>
    </div>
  );
}

/**
 * Activación del acceso al portal: solo la contraseña. El correo con el que entra es el del enlace. La respuesta trae
 * la sesión del portal (otro token que el del equipo): se guarda y se navega al portal con una carga completa para que
 * el proveedor de sesión la tome.
 */
function PortalActivation({ token, inspection }: { token: string; inspection: AccessInspection }) {
  const t = useTranslations('auth.activate');
  const { values, set, errors, formError, submitting, submit } = useZodForm({
    schema: ActivatePortalFormSchema,
    initialValues: INITIAL_PORTAL,
    translate: useSchemaMessages(),
  });
  const isReset = inspection.purpose === 'PortalPasswordReset';
  const portals = inspection.portals;
  const portalName = portals?.inquilino && portals.titular ? 'both' : portals?.titular ? 'owner' : 'tenant';

  const handleSubmit = submit(async (data) => {
    const session = await apiClient<PortalAuthResponse>('/access/complete', {
      method: 'POST',
      body: JSON.stringify({ token, password: data.password }),
    });
    setPortalTokens(session.tokens.accessToken, session.tokens.refreshToken);
    localStorage.setItem(
      'portalPerson',
      JSON.stringify({
        id: session.person.id,
        email: session.person.email,
        firstName: session.person.firstName,
        lastName: session.person.lastName,
        tenantId: session.person.tenantId,
        locale: session.person.locale,
      }),
    );
    assignLocation(localizedPath('/portal'));
  });

  return (
    <div>
      <div className="mb-9">
        <h1 className="h1">{isReset ? t('portalResetTitle') : t('portalTitle')}</h1>
        <p className="lead mt-3 text-base">
          {isReset
            ? t('portalResetIntro', { agency: inspection.agencyName, email: inspection.emailMasked })
            : t('portalIntro', { agency: inspection.agencyName, email: inspection.emailMasked, portal: t(`portalNames.${portalName}`) })}
        </p>
      </div>
      <form onSubmit={handleSubmit} className="space-y-5" noValidate>
        {formError != null && (
          <ErrorNotice error={formError} fallback={typeof formError === 'string' ? undefined : t('error')} />
        )}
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
          {submitting ? t('submitting') : isReset ? t('portalResetSubmit') : t('portalSubmit')}
        </Button>
      </form>
      <p className="mt-8 text-sm text-[var(--color-muted)]">
        <a href={localizedPath('/portal/auth/login')} className="link-underline font-medium text-[var(--color-text)]">
          {t('portalLoginLink')}
        </a>
      </p>
    </div>
  );
}
