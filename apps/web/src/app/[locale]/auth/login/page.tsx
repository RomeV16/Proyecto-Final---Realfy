'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Link, useRouter } from '@/i18n/navigation';
import { useDocumentTitle } from '@/lib/use-document-title';
import { loginSchema } from '@realfy/shared/schemas';
import { setStoredUser, safeRedirectTarget, ApiRequestError } from '@/lib/api-client';
import type { AuthResponse } from '@realfy/shared';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { transition } from '@/lib/transition-store';
import { userRoles } from '@/lib/permissions';
import { assignLocation } from '@/lib/hard-navigation';
import { localeToApplyAfterLogin, pathInLocale } from '@/lib/locale-preference';

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001/api';

/** Lo que se le dice a quien no pudo ingresar: credenciales mal, demasiados intentos, falla del servidor o de la red. */
function loginErrorText(
  err: unknown,
  text: { generic: string; rateLimited: string; server: string; credentials: string; notVerified: string },
): string {
  if (!(err instanceof ApiRequestError)) return text.generic;
  if (err.errorCode === 'EMAIL_NOT_VERIFIED') return text.notVerified;
  if (err.statusCode === 429) return text.rateLimited;
  if (err.statusCode >= 500) return text.server;
  return text.credentials;
}

export default function LoginPage() {
  const t = useTranslations();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState('');
  const [loading, setLoading] = useState(false);
  const [exiting, setExiting] = useState(false);
  const [notVerified, setNotVerified] = useState(false);
  const [resent, setResent] = useState(false);
  useDocumentTitle(t('auth.login.title'));

  const validate = () => {
    const result = loginSchema.safeParse({ email, password });
    if (result.success) { setErrors({}); return true; }
    const fieldErrors: Record<string, string> = {};
    for (const issue of result.error.issues) {
      const field = issue.path[0] as string;
      if (!fieldErrors[field]) fieldErrors[field] = t(issue.message as Parameters<typeof t>[0]);
    }
    setErrors(fieldErrors);
    return false;
  };

  /** Pide de nuevo el correo de verificación del correo escrito; la respuesta es la misma exista o no la cuenta. */
  const resendVerification = async () => {
    try {
      await fetch(`${API_BASE_URL}/access/verification/resend`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
    } catch {
      /* la respuesta no dice nada de la cuenta: se confirma igual */
    }
    setResent(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setServerError('');
    setNotVerified(false);
    setResent(false);
    if (!validate()) return;
    setLoading(true);
    try {
      // Use raw fetch for login so the apiClient refresh-redirect logic
      // (triggered on 401) does not intercept invalid-credentials responses.
      const loginRes = await fetch(`${API_BASE_URL}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ email, password }),
      });
      if (!loginRes.ok) {
        const code = loginRes.status === 403 ? ((await loginRes.json().catch(() => null)) as { error?: string } | null)?.error : undefined;
        if (code === 'EMAIL_NOT_VERIFIED') {
          setNotVerified(true);
          throw new ApiRequestError(loginRes.status, 'EMAIL_NOT_VERIFIED', 'Email not verified');
        }
        throw new ApiRequestError(loginRes.status, loginRes.status === 429 ? 'RATE_LIMITED' : 'INVALID_CREDENTIALS', 'Login failed');
      }
      const res = await loginRes.json() as AuthResponse;
      setStoredUser(res.user);
      // Si llegó acá desde una pantalla del panel, vuelve a ella.
      // Con el idioma guardado en la cuenta distinto del de esta pantalla, se la lleva a su idioma.
      const savedLocale = localeToApplyAfterLogin(res.user);
      const back = safeRedirectTarget(window.location.search);
      if (back) {
        assignLocation(savedLocale ? pathInLocale(back, savedLocale) : back);
        return;
      }
      // Play the cinematic login → panel transition; it covers the navigation.
      transition.start({
        firstName: res.user.firstName,
        lastName: res.user.lastName,
        roles: userRoles(res.user),
      });
      setExiting(true);
      if (savedLocale) router.push('/dashboard', { locale: savedLocale });
      else router.push('/dashboard');
    } catch (err) {
      setServerError(
        loginErrorText(err, {
          generic: t('common.error'),
          rateLimited: t('auth.login.rateLimited'),
          server: t('auth.login.serverError'),
          credentials: t('auth.login.error'),
          notVerified: t('auth.login.emailNotVerified'),
        }),
      );
      setLoading(false);
    }
  };

  return (
    <div
      className={`w-full transition-all duration-300 [transition-timing-function:var(--ease-luxe)] ${
        exiting ? 'opacity-0 translate-y-2' : 'opacity-100'
      }`}
    >
      <div className="mb-9">
        <h1 className="h1">{t('auth.login.title')}</h1>
        <p className="lead mt-3 text-base">{t('auth.login.subtitle')}</p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-5" noValidate>
        {serverError && (
          <div role="alert" className="bg-[color-mix(in_srgb,var(--color-danger)_10%,transparent)] text-[var(--color-danger)] text-sm rounded-lg px-4 py-3 border border-[color-mix(in_srgb,var(--color-danger)_30%,transparent)] animate-[fade-in_0.4s_var(--ease-luxe)]">
            {serverError}
            {notVerified && (
              <div className="mt-2">
                {resent ? (
                  <p role="status">{t('auth.login.verificationResent')}</p>
                ) : (
                  <button type="button" className="link-underline font-medium" onClick={() => void resendVerification()}>
                    {t('auth.login.resendVerification')}
                  </button>
                )}
              </div>
            )}
          </div>
        )}
        <Input
          id="email"
          type="email"
          label={t('auth.login.email')}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={errors.email}
          placeholder={t('placeholders.agencyEmail')}
          autoComplete="email"
          autoFocus
        />
        <Input
          id="password"
          type="password"
          label={t('auth.login.password')}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={errors.password}
          placeholder="••••••••"
          autoComplete="current-password"
        />
        <div className="text-right -mt-2">
          <Link href="/auth/password-reset" className="link-underline text-sm text-[var(--color-muted)]">
            {t('auth.forgot.link')}
          </Link>
        </div>
        <Button type="submit" size="lg" disabled={loading} className="w-full mt-2">
          {loading && <Spinner className="w-4 h-4 text-white" />}
          {loading ? t('common.loading') : t('auth.login.submit')}
        </Button>
      </form>

      <p className="mt-8 text-sm text-[var(--color-muted)]">
        <Link href="/auth/register" className="link-underline font-medium text-[var(--color-text)]">
          {t('auth.login.registerLink')}
        </Link>
      </p>
    </div>
  );
}
