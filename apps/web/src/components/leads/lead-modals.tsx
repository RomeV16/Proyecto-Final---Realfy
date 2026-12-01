'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState, useEffect } from 'react';
import { LeadSource } from '@realfy/shared';
import { Spinner } from '@/components/ui/spinner';
import { apiClient } from '@/lib/api-client';
import { readPositiveAmount } from '@/lib/cash';
import { editableAmount, MONEY_POSITIVE, type NumberLocale } from '@/lib/amount-input';
import { AmountInput } from '@/components/ui/amount-input';
import { can, userRoles } from '@/lib/permissions';
import { ErrorNotice } from '@/components/ui/error-notice';
import { PropertySearch, type PropertyRef } from '@/components/properties/property-search';
import { Dialog, DialogBody, DialogFooter, DialogHeader } from '@/components/ui/dialog';

export interface UserOption {
  id: string;
  firstName: string;
  lastName: string;
  role: string;
  /** Todos sus roles (la API los manda desde los roles múltiples). */
  roles?: string[];
}

/** Lo que los diálogos necesitan saber del interesado. */
interface LeadRef {
  id: string;
  pipeline: { type?: string };
}

export function ReassignModal({ open, lead, users, onClose, onDone }: {
  open: boolean;
  lead: LeadRef | null;
  users: UserOption[];
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useTranslations('leads.actions');
  const tCommon = useTranslations('common');
  const [userId, setUserId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => { if (open) { setUserId(''); setError(null); } }, [open]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!lead || !userId) return;
    setSubmitting(true);
    setError(null);
    try {
      await apiClient(`/leads/${lead.id}/assign`, {
        method: 'PATCH',
        body: JSON.stringify({ assignedToUserId: userId }),
      });
      onDone();
      onClose();
    } catch (err) {
      setError(err);
    } finally { setSubmitting(false); }
  }

  return (
    <Dialog open={open && !!lead} onClose={onClose} busy={submitting} size="sm">
      <form onSubmit={handleSubmit}>
        <DialogHeader>
          <h2 className="text-lg font-semibold text-slate-900">{t('reassignTitle')}</h2>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {error != null && <ErrorNotice error={error} fallback={typeof error === 'string' ? undefined : t('error')} />}
          <select required value={userId} onChange={e => setUserId(e.target.value)}
            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500">
            <option value="">{t('reassignPlaceholder')}</option>
            {users.filter(u => can(userRoles(u), 'leads.assignable')).map(u => (
              <option key={u.id} value={u.id}>{u.firstName} {u.lastName}</option>
            ))}
          </select>
        </DialogBody>
        <DialogFooter>
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 transition-colors">{tCommon('cancel')}</button>
          <button type="submit" disabled={submitting || !userId} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-brand-500 text-white text-sm font-medium hover:bg-brand-600 transition-colors disabled:opacity-50">
            {submitting && <Spinner className="w-4 h-4 text-white" />}
            {tCommon('confirm')}</button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

export function ConvertModal({ open, lead, onClose, onDone }: {
  open: boolean;
  lead: LeadRef | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useTranslations('leads.actions');
  const tRoles = useTranslations('leads.roles');
  const tCommon = useTranslations('common');
  const [role, setRole] = useState('Inquilino');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<unknown>(null);

  // Un interesado de un embudo de venta se convierte en comprador; el resto, en inquilino.
  useEffect(() => {
    if (open) {
      setError(null);
      setRole(lead?.pipeline.type === 'Venta' ? 'Comprador' : 'Inquilino');
    }
  }, [open, lead]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!lead) return;
    setSubmitting(true);
    setError(null);
    try {
      await apiClient(`/leads/${lead.id}/convert`, {
        method: 'POST',
        body: JSON.stringify({ targetRole: role }),
      });
      onDone();
      onClose();
    } catch (err) {
      setError(err);
    } finally { setSubmitting(false); }
  }

  return (
    <Dialog open={open && !!lead} onClose={onClose} busy={submitting} size="sm">
      <form onSubmit={handleSubmit}>
        <DialogHeader>
          <h2 className="text-lg font-semibold text-slate-900">{t('convertTitle')}</h2>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {error != null && <ErrorNotice error={error} fallback={typeof error === 'string' ? undefined : t('error')} />}
          <label className="block text-xs font-medium text-slate-500 mb-1">{t('convertAs')}</label>
          <div className="flex gap-3">
            {(['Inquilino', 'Comprador'] as const).map(r => (
              <label key={r} className={`flex-1 flex items-center justify-center gap-2 px-4 py-3 rounded-lg border cursor-pointer transition-colors ${role === r ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-slate-200 hover:bg-slate-50'}`}>
                <input type="radio" name="role" value={r} checked={role === r} onChange={() => setRole(r)} className="sr-only" />
                <span className="text-sm font-medium">{tRoles(r)}</span>
              </label>
            ))}
          </div>
        </DialogBody>
        <DialogFooter>
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 transition-colors">{tCommon('cancel')}</button>
          <button type="submit" disabled={submitting} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700 transition-colors disabled:opacity-50">
            {submitting && <Spinner className="w-4 h-4 text-white" />}
            {t('convert')}</button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

export function LoseModal({ open, lead, onClose, onDone }: {
  open: boolean;
  lead: LeadRef | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useTranslations('leads.actions');
  const tCommon = useTranslations('common');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => { if (open) { setReason(''); setError(null); } }, [open]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!lead) return;
    if (!reason.trim()) { setError(t('lostReasonRequired')); return; }
    setSubmitting(true);
    setError(null);
    try {
      await apiClient(`/leads/${lead.id}/lose`, {
        method: 'POST',
        body: JSON.stringify({ lostReason: reason }),
      });
      onDone();
      onClose();
    } catch (err) {
      setError(err);
    } finally { setSubmitting(false); }
  }

  return (
    <Dialog open={open && !!lead} onClose={onClose} busy={submitting} size="sm">
      <form onSubmit={handleSubmit}>
        <DialogHeader>
          <h2 className="text-lg font-semibold text-slate-900">{t('markLostTitle')}</h2>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {error != null && <ErrorNotice error={error} fallback={typeof error === 'string' ? undefined : t('error')} />}
          <div>
            <label className="block text-xs font-medium text-slate-500 mb-1">{t('lostReason')}</label>
            <textarea required rows={3} value={reason} onChange={e => setReason(e.target.value)}
              placeholder={t('lostReasonPlaceholder')}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500 resize-none" />
          </div>
        </DialogBody>
        <DialogFooter>
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 transition-colors">{tCommon('cancel')}</button>
          <button type="submit" disabled={submitting || !reason.trim()} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-red-600 text-white text-sm font-medium hover:bg-red-700 transition-colors disabled:opacity-50">
            {submitting && <Spinner className="w-4 h-4 text-white" />}
            {t('markLost')}</button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

/** Datos del interesado que se pueden corregir desde la ficha. */
interface EditableLead {
  id: string;
  notes?: string | null;
  budget?: number | string | null;
  budgetCurrency: string;
  source: string;
  property?: { id: string; title: string } | null;
}

/** Edición de los datos del interesado: notas, presupuesto, propiedad de interés y origen. */
export function EditLeadModal({ open, lead, onClose, onDone }: {
  open: boolean;
  lead: EditableLead | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useTranslations('leads.edit');
  const tForm = useTranslations('leads.form');
  const tSources = useTranslations('leads.sources');
  const tCommon = useTranslations('common');
  const locale = useLocale() as NumberLocale;
  const [form, setForm] = useState({ notes: '', budget: '', budgetCurrency: 'ARS', source: '' });
  const [property, setProperty] = useState<PropertyRef | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    if (open && lead) {
      setForm({
        notes: lead.notes ?? '',
        budget: lead.budget != null ? editableAmount(lead.budget, locale) : '',
        budgetCurrency: lead.budgetCurrency || 'ARS',
        source: lead.source,
      });
      setProperty(lead.property ? { id: lead.property.id, title: lead.property.title } : null);
      setError(null);
    }
  }, [open, lead, locale]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!lead) return;
    const budgetText = form.budget.trim();
    const budget = budgetText ? readPositiveAmount(budgetText, locale, form.budgetCurrency) : null;
    if (budgetText && !budget) {
      setError(tForm('budgetInvalid'));
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await apiClient(`/leads/${lead.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          notes: form.notes,
          budget,
          budgetCurrency: form.budgetCurrency,
          propertyId: property?.id ?? null,
          source: form.source,
        }),
      });
      onDone();
      onClose();
    } catch (err) {
      setError(err);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open && !!lead} onClose={onClose} busy={submitting} size="md">
      <form onSubmit={handleSubmit}>
        <DialogHeader>
          <h2 className="text-lg font-semibold text-slate-900">{t('title')}</h2>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {error != null && <ErrorNotice error={error} fallback={typeof error === 'string' ? undefined : t('error')} />}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="edit-lead-budget" className="block text-xs font-medium text-slate-500 mb-1">{tForm('budget')}</label>
              <AmountInput id="edit-lead-budget" spec={{ ...MONEY_POSITIVE, currency: form.budgetCurrency }} value={form.budget}
                onChange={budget => setForm(f => ({ ...f, budget }))}
                placeholder={tForm('budgetPlaceholder')}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500" />
            </div>
            <div>
              <label htmlFor="edit-lead-currency" className="block text-xs font-medium text-slate-500 mb-1">{tForm('budgetCurrency')}</label>
              <select id="edit-lead-currency" value={form.budgetCurrency}
                onChange={e => setForm(f => ({ ...f, budgetCurrency: e.target.value }))}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500">
                <option value="ARS">ARS</option>
                <option value="USD">USD</option>
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="edit-lead-source" className="block text-xs font-medium text-slate-500 mb-1">{tForm('source')}</label>
            <select id="edit-lead-source" value={form.source} onChange={e => setForm(f => ({ ...f, source: e.target.value }))}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500">
              {Object.values(LeadSource).map(s => <option key={s} value={s}>{tSources(s)}</option>)}
            </select>
          </div>
          <PropertySearch
            value={property}
            onChange={setProperty}
            labels={{
              field: tForm('property'),
              hint: tForm('propertyHint'),
              change: tForm('changeProperty'),
              none: tForm('noProperties'),
              results: tForm('propertyResults'),
            }}
          />
          <div>
            <label htmlFor="edit-lead-notes" className="block text-xs font-medium text-slate-500 mb-1">{tForm('notes')}</label>
            <textarea id="edit-lead-notes" rows={3} maxLength={5000} value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500 resize-none" />
          </div>
        </DialogBody>
        <DialogFooter>
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 transition-colors">{tCommon('cancel')}</button>
          <button type="submit" disabled={submitting} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-brand-500 text-white text-sm font-medium hover:bg-brand-600 transition-colors disabled:opacity-50">
            {submitting && <Spinner className="w-4 h-4 text-white" />}
            {tCommon('save')}
          </button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
