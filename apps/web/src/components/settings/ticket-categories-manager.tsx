'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { apiClient } from '@/lib/api-client';
import { useCan } from '@/lib/permissions';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ErrorNotice } from '@/components/ui/error-notice';
import { EmptyState } from '@/components/ui/empty-state';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useConfirm } from '@/components/ui/confirm-dialog';

interface Category {
  id: string;
  name: string;
  color?: string | null;
  sortOrder: number;
  isActive: boolean;
}

interface Draft {
  name: string;
  color: string;
  sortOrder: string;
}

const EMPTY: Draft = { name: '', color: '', sortOrder: '0' };

/** Administración de las categorías con las que se clasifican los tickets. */
export function TicketCategoriesManager() {
  const t = useTranslations('ticketCategories');
  const canEdit = useCan('tickets.categories');
  const confirm = useConfirm();

  const [items, setItems] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [nameError, setNameError] = useState('');
  const [actionError, setActionError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const list = await apiClient<Category[]>('/ticket-categories?activeOnly=false');
      setItems(Array.isArray(list) ? list : []);
    } catch (err) {
      setLoadError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function startEdit(c: Category) {
    setEditingId(c.id);
    setDraft({ name: c.name, color: c.color ?? '', sortOrder: String(c.sortOrder) });
    setNameError('');
    setActionError(null);
  }

  function reset() {
    setEditingId(null);
    setDraft(EMPTY);
    setNameError('');
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setActionError(null);
    const name = draft.name.trim();
    if (!name) {
      setNameError(t('nameRequired'));
      return;
    }
    const order = Number(draft.sortOrder);
    const body = {
      name,
      color: draft.color.trim() || null,
      sortOrder: Number.isInteger(order) && order >= 0 ? order : 0,
    };
    setSaving(true);
    try {
      if (editingId) {
        await apiClient(`/ticket-categories/${editingId}`, { method: 'PATCH', body: JSON.stringify(body) });
      } else {
        await apiClient('/ticket-categories', { method: 'POST', body: JSON.stringify(body) });
      }
      reset();
      await load();
    } catch (err) {
      setActionError(err);
    } finally {
      setSaving(false);
    }
  }

  async function deactivate(c: Category) {
    const ok = await confirm({
      title: t('deactivate.title'),
      body: t('deactivate.body', { name: c.name }),
      confirmLabel: t('deactivate.confirm'),
      tone: 'danger',
    });
    if (!ok) return;
    setActionError(null);
    try {
      // Dar de baja es una pausa: la categoría sigue a la vista y se reactiva. Eliminar es otra acción.
      await apiClient(`/ticket-categories/${c.id}`, { method: 'PATCH', body: JSON.stringify({ isActive: false }) });
      if (editingId === c.id) reset();
      await load();
    } catch (err) {
      setActionError(err);
    }
  }

  async function remove(c: Category) {
    const ok = await confirm({
      title: t('remove.title'),
      body: t('remove.body', { name: c.name }),
      confirmLabel: t('remove.confirm'),
      tone: 'danger',
    });
    if (!ok) return;
    setActionError(null);
    try {
      await apiClient(`/ticket-categories/${c.id}`, { method: 'DELETE' });
      if (editingId === c.id) reset();
      await load();
    } catch (err) {
      setActionError(err);
    }
  }

  async function reactivate(c: Category) {
    setActionError(null);
    try {
      await apiClient(`/ticket-categories/${c.id}`, { method: 'PATCH', body: JSON.stringify({ isActive: true }) });
      await load();
    } catch (err) {
      setActionError(err);
    }
  }

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="h1">{t('title')}</h1>
        <p className="mt-2 text-sm text-[var(--color-muted)]">{t('subtitle')}</p>
      </div>

      {actionError != null && <ErrorNotice error={actionError} fallback={t('actionError')} />}

      {canEdit && (
        <form onSubmit={save} className="card-lux space-y-4 p-6" aria-label={editingId ? t('editTitle') : t('createTitle')}>
          <h2 className="h3">{editingId ? t('editTitle') : t('createTitle')}</h2>
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_9rem_7rem]">
            <FormField label={t('name')} error={nameError || undefined} required>
              {(c) => (
                <Input
                  {...c}
                  value={draft.name}
                  maxLength={200}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                />
              )}
            </FormField>
            <FormField label={t('color')} hint={t('colorHint')}>
              {(c) => (
                <Input
                  {...c}
                  value={draft.color}
                  maxLength={50}
                  placeholder="#f97316"
                  onChange={(e) => setDraft({ ...draft, color: e.target.value })}
                />
              )}
            </FormField>
            <FormField label={t('sortOrder')}>
              {(c) => (
                <Input
                  {...c}
                  type="number"
                  min={0}
                  value={draft.sortOrder}
                  onChange={(e) => setDraft({ ...draft, sortOrder: e.target.value })}
                />
              )}
            </FormField>
          </div>
          <div className="flex gap-3">
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? t('saving') : editingId ? t('save') : t('create')}
            </Button>
            {editingId && (
              <Button type="button" variant="ghost" onClick={reset}>
                {t('cancel')}
              </Button>
            )}
          </div>
        </form>
      )}

      {loading ? (
        <div className="space-y-2" aria-hidden="true">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      ) : loadError != null ? (
        <div className="space-y-3">
          <ErrorNotice error={loadError} fallback={t('loadError')} />
          <Button variant="secondary" size="sm" onClick={() => void load()}>
            {t('retry')}
          </Button>
        </div>
      ) : items.length === 0 ? (
        <EmptyState iconName="tickets" title={t('empty.title')} subtitle={t('empty.subtitle')} />
      ) : (
        <ul className="divide-y divide-[var(--color-border)] overflow-hidden rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)]">
          {items.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <span
                aria-hidden="true"
                className="h-4 w-4 shrink-0 rounded-full border border-[var(--color-border)]"
                style={c.color ? { backgroundColor: c.color } : undefined}
              />
              <span className={c.isActive ? 'font-medium text-[var(--color-text)]' : 'text-[var(--color-muted)]'}>
                {c.name}
              </span>
              <span className="text-xs tabular-nums text-[var(--color-muted)]">{t('orderLabel', { order: c.sortOrder })}</span>
              {!c.isActive && <Badge variant="neutral">{t('inactive')}</Badge>}
              {canEdit && (
                <span className="ml-auto flex gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => startEdit(c)}
                    aria-label={t('edit', { name: c.name })}
                  >
                    {t('editShort')}
                  </Button>
                  {c.isActive ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void deactivate(c)}
                      aria-label={t('deactivate.open', { name: c.name })}
                    >
                      {t('deactivate.short')}
                    </Button>
                  ) : (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void reactivate(c)}
                      aria-label={t('reactivate', { name: c.name })}
                    >
                      {t('reactivateShort')}
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void remove(c)}
                    aria-label={t('remove.open', { name: c.name })}
                  >
                    {t('remove.short')}
                  </Button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
