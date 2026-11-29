'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { extractVariableNames, renderTemplate } from '@realfy/shared';
import { apiClient } from '@/lib/api-client';
import { useCan } from '@/lib/permissions';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ErrorNotice } from '@/components/ui/error-notice';
import { EmptyState } from '@/components/ui/empty-state';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { PaginationBar } from '@/components/ui/pagination';
import { useConfirm } from '@/components/ui/confirm-dialog';

interface EmailTemplate {
  id: string;
  name: string;
  subject: string;
  body: string;
  variables: string[];
  isActive: boolean;
}

interface Page {
  items: EmailTemplate[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

interface Draft {
  name: string;
  subject: string;
  body: string;
  isActive: boolean;
}

const EMPTY: Draft = { name: '', subject: '', body: '', isActive: true };
const LIMIT = 20;

/** Variables que un correo a un interesado resuelve solo al enviarse (ver la vista previa de la ficha). */
const KNOWN_VARIABLES = ['nombre', 'apellido', 'nombreCompleto', 'email', 'telefono', 'propiedad', 'direccion', 'precio', 'etapa', 'agente'] as const;

/**
 * Administración de las plantillas de correo con las que se escribe a los interesados: alta, edición, baja y
 * vista previa con valores de ejemplo. La vista previa del cuerpo va en un marco aislado sin scripts, porque la
 * plantilla es HTML escrito por una persona.
 */
export function EmailTemplatesManager() {
  const t = useTranslations('emailTemplates');
  const canEdit = useCan('emailTemplates.manage');
  const confirm = useConfirm();

  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [samples, setSamples] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Partial<Record<keyof Draft, string>>>({});
  const [actionError, setActionError] = useState<unknown>(null);
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setData(await apiClient<Page>(`/email-templates?page=${page}&limit=${LIMIT}`));
    } catch (err) {
      setLoadError(err);
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => {
    void load();
  }, [load]);

  const detected = useMemo(() => {
    if (!draft) return [];
    return [...new Set([...extractVariableNames(draft.subject), ...extractVariableNames(draft.body)])];
  }, [draft]);

  const previewBody = useMemo(
    () => (draft ? renderTemplate(draft.body, samples) : ''),
    [draft, samples],
  );
  const previewSubject = useMemo(
    () => (draft ? renderTemplate(draft.subject, samples) : ''),
    [draft, samples],
  );

  function startCreate() {
    setEditingId(null);
    setDraft(EMPTY);
    setSamples({});
    setErrors({});
    setActionError(null);
    setNotice('');
  }

  function startEdit(tmpl: EmailTemplate) {
    setEditingId(tmpl.id);
    setDraft({ name: tmpl.name, subject: tmpl.subject, body: tmpl.body, isActive: tmpl.isActive });
    setSamples({});
    setErrors({});
    setActionError(null);
    setNotice('');
  }

  function close() {
    setDraft(null);
    setEditingId(null);
    setErrors({});
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!draft) return;
    const next: Partial<Record<keyof Draft, string>> = {};
    if (!draft.name.trim()) next.name = t('validation.nameRequired');
    if (!draft.subject.trim()) next.subject = t('validation.subjectRequired');
    if (!draft.body.trim()) next.body = t('validation.bodyRequired');
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    setSaving(true);
    setActionError(null);
    try {
      const body = JSON.stringify({
        name: draft.name.trim(),
        subject: draft.subject.trim(),
        body: draft.body,
        variables: detected,
        isActive: draft.isActive,
      });
      if (editingId) await apiClient(`/email-templates/${editingId}`, { method: 'PATCH', body });
      else await apiClient('/email-templates', { method: 'POST', body });
      setNotice(editingId ? t('toast.updated') : t('toast.created'));
      close();
      await load();
    } catch (err) {
      setActionError(err);
    } finally {
      setSaving(false);
    }
  }

  async function remove(tmpl: EmailTemplate) {
    const ok = await confirm({
      title: t('delete.title'),
      body: t('delete.description'),
      confirmLabel: t('delete.confirm'),
      tone: 'danger',
    });
    if (!ok) return;
    setActionError(null);
    try {
      await apiClient(`/email-templates/${tmpl.id}`, { method: 'DELETE' });
      setNotice(t('delete.success'));
      if (editingId === tmpl.id) close();
      // Si era la última de la página, se vuelve a la anterior.
      if (data && data.items.length === 1 && page > 1) setPage(page - 1);
      else await load();
    } catch (err) {
      setActionError(err);
    }
  }

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="h1">{t('title')}</h1>
          <p className="mt-2 text-sm text-[var(--color-muted)]">{t('subtitle')}</p>
        </div>
        {canEdit && !draft && <Button onClick={startCreate}>{t('newTemplate')}</Button>}
      </div>

      {notice && (
        <p role="status" className="rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-sm text-[var(--color-success)]">
          {notice}
        </p>
      )}
      {actionError != null && <ErrorNotice error={actionError} fallback={t('toast.error')} />}

      {canEdit && draft && (
        <form onSubmit={save} className="card-lux space-y-4 p-6" aria-label={editingId ? t('edit.title') : t('create.title')}>
          <h2 className="h3">{editingId ? t('edit.title') : t('create.title')}</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label={t('form.name')} error={errors.name} required>
              {(c) => (
                <Input
                  {...c}
                  value={draft.name}
                  maxLength={100}
                  placeholder={t('form.namePlaceholder')}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                />
              )}
            </FormField>
            <FormField label={t('form.subject')} error={errors.subject} required>
              {(c) => (
                <Input
                  {...c}
                  value={draft.subject}
                  maxLength={500}
                  placeholder={t('form.subjectPlaceholder')}
                  onChange={(e) => setDraft({ ...draft, subject: e.target.value })}
                />
              )}
            </FormField>
          </div>
          <FormField label={t('form.body')} error={errors.body} hint={t('form.bodyHint')} required>
            {(c) => (
              <Textarea
                {...c}
                rows={10}
                value={draft.body}
                maxLength={50000}
                placeholder={t('form.bodyPlaceholder')}
                onChange={(e) => setDraft({ ...draft, body: e.target.value })}
              />
            )}
          </FormField>
          <label className="flex items-center gap-2 text-sm text-[var(--color-text)]">
            <input
              type="checkbox"
              checked={draft.isActive}
              onChange={(e) => setDraft({ ...draft, isActive: e.target.checked })}
            />
            {t('form.isActive')}
          </label>

          {detected.length > 0 && (
            <div className="space-y-3">
              <p className="text-sm font-medium text-[var(--color-text)]">{t('form.variables')}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                {detected.map((name) => (
                  <FormField
                    key={name}
                    label={`{{${name}}}`}
                    hint={(KNOWN_VARIABLES as readonly string[]).includes(name) ? undefined : t('form.unknownVariable')}
                  >
                    {(c) => (
                      <Input
                        {...c}
                        value={samples[name] ?? ''}
                        placeholder={t('form.sampleValue')}
                        onChange={(e) => setSamples({ ...samples, [name]: e.target.value })}
                      />
                    )}
                  </FormField>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-2 rounded-lg border border-[var(--color-border)] p-4">
            <p className="text-sm font-medium text-[var(--color-text)]">{t('form.preview')}</p>
            <p className="text-xs text-[var(--color-muted)]">{t('form.previewSubject')}</p>
            <p className="text-sm font-medium text-[var(--color-text)]">{previewSubject}</p>
            <p className="text-xs text-[var(--color-muted)]">{t('form.previewBody')}</p>
            <iframe
              title={t('form.previewBody')}
              sandbox=""
              srcDoc={previewBody}
              className="h-48 w-full rounded-md border border-[var(--color-border)] bg-white"
            />
          </div>

          <div className="flex gap-3">
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? (editingId ? t('edit.submitting') : t('create.submitting')) : editingId ? t('edit.submit') : t('create.submit')}
            </Button>
            <Button type="button" variant="ghost" onClick={close} disabled={saving}>
              {t('cancel')}
            </Button>
          </div>
        </form>
      )}

      {loading && !data ? (
        <div className="space-y-2" aria-hidden="true">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      ) : loadError != null ? (
        <div className="space-y-3">
          <ErrorNotice error={loadError} fallback={t('loadError')} onRetry={() => void load()} />
        </div>
      ) : (data?.items.length ?? 0) === 0 ? (
        <EmptyState iconName="mail" title={t('empty.title')} subtitle={canEdit ? t('empty.subtitle') : undefined} />
      ) : (
        <>
          <ul className="divide-y divide-[var(--color-border)] overflow-hidden rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)]">
            {data?.items.map((tmpl) => (
              <li key={tmpl.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className={tmpl.isActive ? 'font-medium text-[var(--color-text)]' : 'text-[var(--color-muted)]'}>{tmpl.name}</p>
                  <p className="truncate text-xs text-[var(--color-muted)]">{tmpl.subject}</p>
                </div>
                {!tmpl.isActive && <Badge variant="neutral">{t('inactive')}</Badge>}
                {canEdit && (
                  <span className="ml-auto flex gap-2">
                    <Button variant="secondary" size="sm" onClick={() => startEdit(tmpl)} aria-label={t('editLabel', { name: tmpl.name })}>
                      {t('editShort')}
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => void remove(tmpl)} aria-label={t('deleteLabel', { name: tmpl.name })}>
                      {t('delete.short')}
                    </Button>
                  </span>
                )}
              </li>
            ))}
          </ul>
          {data && <PaginationBar page={page} totalPages={data.totalPages} total={data.total} limit={LIMIT} onPageChange={setPage} />}
        </>
      )}
    </div>
  );
}
