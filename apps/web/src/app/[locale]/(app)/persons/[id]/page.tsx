'use client';

import { useTranslations } from 'next-intl';
import { useParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useRouter } from '@/i18n/navigation';
import { apiClient, ApiRequestError } from '@/lib/api-client';
import { PersonRole } from '@realfy/shared';
import { Fragment, useState, useEffect, useCallback, useRef } from 'react';
import { PersonForm, type PersonFormData } from '@/components/persons/person-form';
import { PersonRoleBadge } from '@/components/persons/person-role-badge';
import { PersonConsents } from '@/components/persons/person-consents';
import { EntityRow } from '@/components/ui/entity-card';
import { ErrorNotice } from '@/components/ui/error-notice';
import { DeleteBlockedNotice } from '@/components/ui/blocking-contracts';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { Icon } from '@/components/ui/icon';
import { formatLocalDate } from '@/lib/format';
import { useCan, useCanRead } from '@/lib/permissions';
import { DeletedNotice } from '@/components/ui/deleted-notice';
import { ReadGate } from '@/components/ui/read-gate';
import { PersonBankAccounts } from '@/components/parties/person-bank-accounts';
import { PersonPowers } from '@/components/parties/person-powers';
import { PersonLessorships } from '@/components/parties/person-lessorships';

/* ──────────── Types ──────────── */

interface PersonRoleAssignment {
  id: string;
  role: string;
  assignedAt: string;
  propertyId?: string | null;
  guarantorForPersonId?: string | null;
}

interface PropertyOption {
  id: string;
  title: string;
  deletedAt?: string | null;
  street?: string;
  city?: string;
}

interface PersonOption {
  id: string;
  firstName: string;
  lastName: string;
  deletedAt?: string | null;
}

interface PersonDocument {
  id: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  url: string;
  createdAt: string;
}

interface PersonBankAccount {
  id: string;
  currency: string;
  bankName?: string | null;
  cbu?: string | null;
  alias?: string | null;
  isDefault: boolean;
}

interface PersonDetail {
  id: string;
  firstName: string;
  lastName: string;
  email?: string;
  phone?: string;
  phone2?: string;
  cuit?: string;
  fiscalCondition?: string;
  personType?: string;
  dni?: string | null;
  address?: string | null;
  maritalStatus?: string | null;
  nationality?: string | null;
  payoutMethod?: string | null;
  bankAccounts?: PersonBankAccount[];
  notes?: string;
  isActive: boolean;
  /** Persona eliminada: la ficha se muestra solo para consulta. */
  deletedAt?: string | null;
  deletedBy?: { id: string; name: string } | null;
  roles: PersonRoleAssignment[];
  documents: PersonDocument[];
  createdAt: string;
  updatedAt: string;
}

/* ──────────── Helpers ──────────── */

/** Cuenta que alimenta los campos bancarios del formulario: la predeterminada en pesos. */
function formAccount(detail: PersonDetail): PersonBankAccount | undefined {
  const accounts = detail.bankAccounts ?? [];
  return accounts.find((a) => a.currency === 'ARS' && a.isDefault) ?? accounts.find((a) => a.isDefault);
}

function toFormData(detail: PersonDetail): PersonFormData {
  const account = formAccount(detail);
  return {
    id: detail.id,
    firstName: detail.firstName,
    lastName: detail.lastName,
    email: detail.email || '',
    phone: detail.phone || '',
    phone2: detail.phone2 || '',
    cuit: detail.cuit || '',
    fiscalCondition: detail.fiscalCondition || '',
    personType: detail.personType || '',
    dni: detail.dni || '',
    address: detail.address || '',
    maritalStatus: detail.maritalStatus || '',
    nationality: detail.nationality || '',
    payoutMethod: detail.payoutMethod || '',
    bankName: account?.bankName || '',
    cbu: account?.cbu || '',
    bankAlias: account?.alias || '',
    notes: detail.notes || '',
  };
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/* ──────────── Role Management Section ──────────── */

const ROLES_NEED_PROPERTY = [PersonRole.Propietario, PersonRole.Inquilino, PersonRole.Comprador];
const ROLES_NEED_GUARANTEE = [PersonRole.Garante];

function RoleSection({
  personId,
  roles,
  onRolesChange,
  canEdit,
}: {
  personId: string;
  roles: PersonRoleAssignment[];
  onRolesChange: (roles: PersonRoleAssignment[]) => void;
  canEdit: boolean;
}) {
  const t = useTranslations('persons');
  const tRoles = useTranslations('persons.roles');
  const tCommon = useTranslations('common');
  const confirm = useConfirm();
  const [newRole, setNewRole] = useState('');
  const [propertyId, setPropertyId] = useState('');
  const [guarantorForPersonId, setGuarantorForPersonId] = useState('');
  const [properties, setProperties] = useState<PropertyOption[]>([]);
  const [propietarios, setPropietarios] = useState<PersonOption[]>([]);
  const [adding, setAdding] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  const assignedRoles = roles.map((r) => r.role);
  const availableRoles = Object.values(PersonRole).filter(
    (r) => !assignedRoles.includes(r)
  );

  const needsProperty = ROLES_NEED_PROPERTY.includes(newRole as PersonRole);
  const needsGuarantee = ROLES_NEED_GUARANTEE.includes(newRole as PersonRole);

  // Load properties when role needs one
  useEffect(() => {
    if (!needsProperty && !needsGuarantee) return;
    if (needsProperty && properties.length === 0) {
      apiClient<{ items: PropertyOption[] }>('/properties?limit=100')
        .then((r) => setProperties(r.items))
        .catch(() => {});
    }
    if (needsGuarantee && propietarios.length === 0) {
      apiClient<{ items: { id: string; firstName: string; lastName: string }[] }>(
        '/persons?limit=100&role=Propietario'
      )
        .then((r) => setPropietarios(r.items))
        .catch(() => {});
    }
  }, [needsProperty, needsGuarantee, properties.length, propietarios.length]);

  // Eagerly resolve names shown in existing role badges (property / guarantor)
  const hasPropertyRole = roles.some((r) => r.propertyId);
  const hasGuarantorRole = roles.some((r) => r.guarantorForPersonId);
  useEffect(() => {
    // Los nombres de los roles ya asignados se resuelven también para lo dado de baja.
    if (hasPropertyRole && properties.length === 0) {
      apiClient<{ items: PropertyOption[] }>('/properties?limit=100&deleted=include')
        .then((r) => setProperties(r.items))
        .catch(() => {});
    }
    if (hasGuarantorRole && propietarios.length === 0) {
      apiClient<{ items: PersonOption[] }>('/persons?limit=100&role=Propietario&deleted=include')
        .then((r) => setPropietarios(r.items))
        .catch(() => {});
    }
  }, [hasPropertyRole, hasGuarantorRole, properties.length, propietarios.length]);

  const propertyName = (id?: string | null) => {
    if (!id) return '';
    const p = properties.find((x) => x.id === id);
    if (!p) return `#${id.slice(0, 8)}`;
    return p.deletedAt ? `${p.title} ${tCommon('deletedSuffix')}` : p.title;
  };
  const guarantorName = (id?: string | null) => {
    if (!id) return '';
    const g = propietarios.find((p) => p.id === id);
    if (!g) return `#${id.slice(0, 8)}`;
    const name = `${g.firstName} ${g.lastName}`;
    return g.deletedAt ? `${name} ${tCommon('deletedSuffix')}` : name;
  };

  async function handleAddRole() {
    if (!newRole) return;
    if (needsProperty && !propertyId) {
      setError(tRoles('propertyRequired'));
      return;
    }
    if (needsGuarantee && !guarantorForPersonId) {
      setError(tRoles('guarantorRequired'));
      return;
    }
    setAdding(true);
    setError(null);
    try {
      const payload: Record<string, unknown> = { role: newRole };
      if (needsProperty && propertyId) payload.propertyId = propertyId;
      if (needsGuarantee && guarantorForPersonId) payload.guarantorForPersonId = guarantorForPersonId;
      const res = await apiClient<PersonRoleAssignment>(`/persons/${personId}/roles`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      onRolesChange([...roles, res]);
      setNewRole('');
      setPropertyId('');
      setGuarantorForPersonId('');
    } catch (err) {
      if (err instanceof ApiRequestError) setError(err);
    } finally {
      setAdding(false);
    }
  }

  async function handleRemoveRole(roleId: string) {
    const ok = await confirm({
      body: tRoles('removeConfirm'),
      confirmLabel: tRoles('remove'),
      tone: 'danger',
    });
    if (!ok) return;
    setRemovingId(roleId);
    setError(null);
    try {
      await apiClient(`/persons/${personId}/roles/${roleId}`, { method: 'DELETE' });
      onRolesChange(roles.filter((r) => r.id !== roleId));
    } catch (err) {
      if (err instanceof ApiRequestError) setError(err);
    } finally {
      setRemovingId(null);
    }
  }

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-5">
      <h3 className="text-base font-semibold text-slate-900 pb-2 mb-4 border-b border-slate-100">
        {tRoles('title')}
      </h3>

      {error != null && <ErrorNotice error={error} className="mb-3" />}

      {roles.length === 0 ? (
        <p className="text-sm text-slate-400 mb-4">{tRoles('noRoles')}</p>
      ) : (
        <div className="flex flex-wrap gap-2 mb-4">
          {roles.map((r) => (
            <div key={r.id} className="inline-flex items-center gap-1.5">
              <PersonRoleBadge role={r.role} size="md" />
              {r.propertyId ? (
                <span className="text-xs text-slate-500 italic">
                  {propertyName(r.propertyId)}
                </span>
              ) : r.guarantorForPersonId ? (
                <span className="text-xs text-slate-500 italic">
                  ↳ {guarantorName(r.guarantorForPersonId)}
                </span>
              ) : null}
              {canEdit && (
                <button
                  type="button"
                  disabled={removingId === r.id}
                  onClick={() => handleRemoveRole(r.id)}
                  className="w-5 h-5 flex items-center justify-center rounded-full text-slate-400 hover:text-red-500 hover:bg-red-50 transition-colors disabled:opacity-50"
                  title={tRoles('remove')}
                >
                  <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
                  </svg>
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {canEdit && availableRoles.length > 0 && (
        <div className="space-y-3 pt-2 border-t border-slate-100">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
            <div>
              <label htmlFor="newRole" className="block text-sm font-medium text-slate-700 mb-1.5">
                {tRoles('add')}
              </label>
              <select
                id="newRole"
                value={newRole}
                onChange={(e) => { setNewRole(e.target.value); setPropertyId(''); setGuarantorForPersonId(''); }}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500"
              >
                <option value="">{tRoles('addPlaceholder')}</option>
                {availableRoles.map((r) => (
                  <option key={r} value={r}>{t(`roles.${r}`)}</option>
                ))}
              </select>
            </div>

            {needsProperty && (
              <div>
                <label htmlFor="roleProperty" className="block text-sm font-medium text-slate-700 mb-1.5">
                  {tRoles('property')}
                </label>
                <select
                  id="roleProperty"
                  value={propertyId}
                  onChange={(e) => setPropertyId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500"
                >
                  <option value="">{tRoles('propertyPlaceholder')}</option>
                  {properties.filter((p) => !p.deletedAt).map((p) => (
                    <option key={p.id} value={p.id}>{p.title}{p.street ? ` — ${p.street}` : ''}</option>
                  ))}
                </select>
              </div>
            )}

            {needsGuarantee && (
              <div>
                <label htmlFor="roleGuarantee" className="block text-sm font-medium text-slate-700 mb-1.5">
                  {tRoles('guarantorFor')}
                </label>
                <select
                  id="roleGuarantee"
                  value={guarantorForPersonId}
                  onChange={(e) => setGuarantorForPersonId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500"
                >
                  <option value="">{tRoles('guarantorForPlaceholder')}</option>
                  {propietarios.filter((p) => !p.deletedAt).map((p) => (
                    <option key={p.id} value={p.id}>{p.firstName} {p.lastName}</option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <button
            type="button"
            disabled={
              !newRole ||
              (needsProperty && !propertyId) ||
              (needsGuarantee && !guarantorForPersonId) ||
              adding
            }
            onClick={handleAddRole}
            className="px-4 py-2.5 rounded-lg border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {tRoles('add')}
          </button>
        </div>
      )}
    </div>
  );
}

/* ──────────── Documents Section ──────────── */

function DocumentsSection({
  personId,
  documents,
  onDocumentsChange,
  canEdit,
}: {
  personId: string;
  documents: PersonDocument[];
  onDocumentsChange: (docs: PersonDocument[]) => void;
  canEdit: boolean;
}) {
  const t = useTranslations('persons.documents');
  const confirm = useConfirm();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);

    try {
      const formData = new FormData();
      formData.append('file', file);

      // Use fetch directly for multipart — apiClient sets Content-Type to JSON
      const baseUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001/api';
      const rawRes = await fetch(`${baseUrl}/persons/${personId}/documents`, {
        method: 'POST',
        credentials: 'include' as RequestCredentials,
        body: formData,
      });

      if (!rawRes.ok) {
        const body = await rawRes.json().catch(() => ({ message: rawRes.statusText }));
        const code = typeof body.error === 'string' ? body.error : '';
        const text = typeof body.message === 'string' && body.message ? body.message : rawRes.statusText;
        throw new ApiRequestError(rawRes.status, code, text, body);
      }

      const res = await rawRes.json() as PersonDocument;
      onDocumentsChange([...documents, res]);
    } catch (err) {
      if (err instanceof ApiRequestError) setError(err);
      else setError(t('uploadError'));
    } finally {
      setUploading(false);
      // Reset file input
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleDelete(docId: string) {
    const ok = await confirm({
      body: t('deleteConfirm'),
      confirmLabel: t('delete'),
      tone: 'danger',
    });
    if (!ok) return;
    setDeletingId(docId);
    setError(null);
    try {
      await apiClient(`/persons/${personId}/documents/${docId}`, { method: 'DELETE' });
      onDocumentsChange(documents.filter((d) => d.id !== docId));
    } catch (err) {
      if (err instanceof ApiRequestError) setError(err);
      else setError(t('deleteError'));
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-5">
      <h3 className="text-base font-semibold text-slate-900 pb-2 mb-4 border-b border-slate-100">
        {t('title')}
      </h3>

      {error != null && <ErrorNotice error={error} className="mb-3" />}

      {documents.length === 0 ? (
        <p className="text-sm text-slate-400 mb-4">{t('noDocuments')}</p>
      ) : (
        <div className="space-y-2.5 mb-4">
          {documents.map((doc) => (
            <EntityRow
              key={doc.id}
              leading={
                <span
                  className="flex h-10 w-10 items-center justify-center rounded-full"
                  style={{
                    backgroundColor:
                      'color-mix(in oklab, var(--color-info) 14%, var(--color-surface))',
                    color: 'var(--color-info)',
                  }}
                >
                  <Icon name="contracts" className="h-5 w-5" strokeWidth={1.9} />
                </span>
              }
              title={
                <a
                  href={doc.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="relative z-[2] truncate transition-colors hover:text-[var(--color-brand-600)]"
                >
                  {doc.fileName}
                </a>
              }
              subtitle={`${formatFileSize(doc.fileSize)} · ${formatLocalDate(doc.createdAt, 'numeric')}`}
              actions={
                <>
                  <EntityRow.Action
                    href={doc.url}
                    icon="download"
                    variant="ghost"
                    className="hidden sm:inline-flex"
                  >
                    {t('download')}
                  </EntityRow.Action>
                  {canEdit && (
                    <EntityRow.Action
                      variant="quiet"
                      disabled={deletingId === doc.id}
                      onClick={() => handleDelete(doc.id)}
                      title={t('delete')}
                      className="text-[var(--color-danger)] hover:bg-[color-mix(in_oklab,var(--color-danger)_10%,var(--color-surface))]"
                    >
                      {t('delete')}
                    </EntityRow.Action>
                  )}
                </>
              }
            />
          ))}
        </div>
      )}

      {/* Upload button */}
      {canEdit && (
        <div>
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.jpg,.jpeg,.png,.webp,.tif,.tiff"
            onChange={handleFileChange}
            className="hidden"
            id="doc-upload"
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-dashed border-slate-300 text-sm text-slate-600 hover:border-brand-400 hover:text-brand-600 hover:bg-brand-50/50 transition-colors disabled:opacity-50"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5m-13.5-9L12 3m0 0 4.5 4.5M12 3v13.5" />
            </svg>
            {uploading ? '...' : t('upload')}
          </button>
          <p className="text-xs text-slate-400 mt-1.5">{t('uploadHint')}</p>
        </div>
      )}
    </div>
  );
}

/* ──────────── Scoring Section ──────────── */

interface TenantScoreData {
  id: string;
  guaranteeScore: number;
  jobStabilityScore: number;
  referencesScore: number;
  paymentHistoryScore: number;
  manualRating: number;
  totalScore: number | string;
  notes: string | null;
  scoredAt: string;
  scoredBy: { id: string; firstName: string; lastName: string };
}

const SCORE_FACTORS = [
  'guarantee',
  'jobStability',
  'references',
  'paymentHistory',
  'manualRating',
] as const;

function ScoringSection({ personId, readOnly = false }: { personId: string; readOnly?: boolean }) {
  const t = useTranslations('scoring');
  const [score, setScore] = useState<TenantScoreData | null>(null);
  const [loading, setLoading] = useState(true);
  const [notScored, setNotScored] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [formValues, setFormValues] = useState({
    guaranteeScore: 0,
    jobStabilityScore: 0,
    referencesScore: 0,
    paymentHistoryScore: 0,
    manualRating: 0,
    notes: '',
  });

  const loadScore = useCallback(async () => {
    try {
      const data = await apiClient<TenantScoreData>(`/scoring/persons/${personId}`);
      setScore(data);
      setNotScored(false);
      setFormValues({
        guaranteeScore: data.guaranteeScore,
        jobStabilityScore: data.jobStabilityScore,
        referencesScore: data.referencesScore,
        paymentHistoryScore: data.paymentHistoryScore,
        manualRating: data.manualRating,
        notes: data.notes || '',
      });
    } catch (err) {
      if (err instanceof ApiRequestError && err.statusCode === 404) {
        setNotScored(true);
      } else if (err instanceof ApiRequestError) {
        setError(err);
      }
    } finally {
      setLoading(false);
    }
  }, [personId]);

  useEffect(() => {
    loadScore();
  }, [loadScore]);

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      await apiClient(`/scoring/persons/${personId}`, {
        method: 'PUT',
        body: JSON.stringify({
          guaranteeScore: formValues.guaranteeScore,
          jobStabilityScore: formValues.jobStabilityScore,
          referencesScore: formValues.referencesScore,
          paymentHistoryScore: formValues.paymentHistoryScore,
          manualRating: formValues.manualRating,
          notes: formValues.notes || undefined,
        }),
      });
      setEditing(false);
      setLoading(true);
      await loadScore();
    } catch (err) {
      if (err instanceof ApiRequestError) setError(err);
      else setError(t('saveError'));
    } finally {
      setSaving(false);
    }
  }

  function handleFieldChange(field: string, value: number | string) {
    setFormValues((prev) => ({
      ...prev,
      [field]: typeof value === 'number' ? Math.max(0, Math.min(100, value)) : value,
    }));
  }

  if (loading) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-5">
        <div className="animate-pulse space-y-3">
          <div className="h-5 bg-slate-200 rounded w-32" />
          <div className="h-4 bg-slate-100 rounded w-full" />
          <div className="h-4 bg-slate-100 rounded w-3/4" />
        </div>
      </div>
    );
  }

  const scoreFactorMap: Record<string, string> = {
    guarantee: 'guaranteeScore',
    jobStability: 'jobStabilityScore',
    references: 'referencesScore',
    paymentHistory: 'paymentHistoryScore',
    manualRating: 'manualRating',
  };

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-5">
      <div className="flex items-center justify-between pb-2 mb-4 border-b border-slate-100">
        <h3 className="text-base font-semibold text-slate-900">{t('sectionTitle')}</h3>
        {score && !editing && !readOnly && (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="text-sm text-brand-600 hover:text-brand-700 font-medium transition-colors"
          >
            {t('edit')}
          </button>
        )}
      </div>

      {error != null && <ErrorNotice error={error} className="mb-3" />}

      {notScored && !editing ? (
        <div className="text-center py-4">
          <p className="text-sm text-slate-400 mb-3">{t('noScore')}</p>
          {!readOnly && (
            <button
              type="button"
              onClick={() => setEditing(true)}
              className="px-4 py-2 rounded-lg bg-brand-500 text-white text-sm font-medium hover:bg-brand-600 transition-colors"
            >
              {t('scoreButton')}
            </button>
          )}
        </div>
      ) : editing ? (
        <div className="space-y-4">
          {SCORE_FACTORS.map((factor) => {
            const fieldKey = scoreFactorMap[factor];
            const value = (formValues as any)[fieldKey] as number;
            return (
              <div key={factor} className="space-y-1">
                <div className="flex items-center justify-between">
                  <label htmlFor={`score-${factor}`} className="text-sm font-medium text-slate-700">
                    {t(`factors.${factor}`)}
                  </label>
                  <span className="text-sm font-mono text-slate-500 tabular-nums w-8 text-right">
                    {value}
                  </span>
                </div>
                <input
                  id={`score-${factor}`}
                  type="range"
                  min={0}
                  max={100}
                  value={value}
                  onChange={(e) => handleFieldChange(fieldKey, parseInt(e.target.value, 10))}
                  className="w-full h-2 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-brand-500"
                />
              </div>
            );
          })}

          <div>
            <label htmlFor="score-notes" className="block text-sm font-medium text-slate-700 mb-1.5">
              {t('notes')}
            </label>
            <textarea
              id="score-notes"
              rows={2}
              value={formValues.notes}
              onChange={(e) => handleFieldChange('notes', e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500"
              placeholder={t('notesPlaceholder')}
            />
          </div>

          <div className="flex gap-2 justify-end pt-2">
            <button
              type="button"
              onClick={() => {
                setEditing(false);
                if (score) {
                  setFormValues({
                    guaranteeScore: score.guaranteeScore,
                    jobStabilityScore: score.jobStabilityScore,
                    referencesScore: score.referencesScore,
                    paymentHistoryScore: score.paymentHistoryScore,
                    manualRating: score.manualRating,
                    notes: score.notes || '',
                  });
                }
              }}
              className="px-4 py-2 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 transition-colors"
            >
              {t('cancel')}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="px-4 py-2 rounded-lg bg-brand-500 text-white text-sm font-medium hover:bg-brand-600 transition-colors disabled:opacity-50"
            >
              {saving ? '...' : t('save')}
            </button>
          </div>
        </div>
      ) : score ? (
        <div className="space-y-3">
          {SCORE_FACTORS.map((factor) => {
            const fieldKey = scoreFactorMap[factor];
            const value = (score as any)[fieldKey] as number;
            return (
              <div key={factor}>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-sm text-slate-600">{t(`factors.${factor}`)}</span>
                  <span className="text-sm font-mono text-slate-900 tabular-nums">{value}</span>
                </div>
                <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-brand-500 rounded-full transition-all"
                    style={{ width: `${value}%` }}
                  />
                </div>
              </div>
            );
          })}

          <div className="pt-3 border-t border-slate-100 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-slate-900">{t('totalScore')}</span>
              <span className="text-lg font-bold text-brand-600 tabular-nums">
                {Number(score.totalScore).toFixed(1)}
              </span>
            </div>

            {score.notes && (
              <div>
                <span className="text-xs text-slate-500">{t('notes')}</span>
                <p className="text-sm text-slate-700 mt-0.5">{score.notes}</p>
              </div>
            )}

            <p className="text-xs text-slate-400">
              {t('scoredBy')} {score.scoredBy.firstName} {score.scoredBy.lastName}
              {' · '}
              {formatLocalDate(score.scoredAt, 'numeric')}
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/* ──────────── Main Page ──────────── */

export default function PersonDetailPage() {
  const t = useTranslations('persons');
  const tTabs = useTranslations('parties.personTabs');
  const tCommon = useTranslations('common');
  const router = useRouter();
  const params = useParams();
  const personId = params.id as string;

  const [person, setPerson] = useState<PersonDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [editing, setEditing] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [deleteError, setDeleteError] = useState<unknown>(null);
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<'data' | 'accounts' | 'powers' | 'lessorships'>('data');

  // Una persona eliminada se ve para consulta (los históricos la enlazan): sin acciones.
  const deleted = Boolean(person?.deletedAt);
  const canEdit = useCan('persons.manage') && !deleted;
  const canDelete = useCan('persons.delete') && !deleted;
  const canReadDocument = useCanRead('persons.document');
  const canScore = useCan('persons.scoring');

  const loadPerson = useCallback(async () => {
    try {
      const data = await apiClient<PersonDetail>(`/persons/${personId}`);
      setPerson(data);
    } catch (err) {
      if (err instanceof ApiRequestError && err.statusCode === 404) {
        setNotFound(true);
      }
    } finally {
      setLoading(false);
    }
  }, [personId]);

  useEffect(() => {
    loadPerson();
  }, [loadPerson]);

  async function handleDelete() {
    setDeleteError(null);
    try {
      await apiClient(`/persons/${personId}`, { method: 'DELETE' });
      // El listado vuelve a pedirse: la persona eliminada ya no tiene que verse.
      await queryClient.invalidateQueries({ queryKey: ['persons'] });
      router.push('/persons');
    } catch (err) {
      setDeleteConfirm(false);
      setDeleteError(err);
    }
  }

  // Loading
  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin w-8 h-8 border-2 border-brand-500 border-t-transparent rounded-full" />
      </div>
    );
  }

  // Not found
  if (notFound || !person) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <div className="w-16 h-16 rounded-2xl bg-slate-100 flex items-center justify-center mb-4">
          <svg className="w-8 h-8 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m9-.75a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9 3.75h.008v.008H12v-.008Z" />
          </svg>
        </div>
        <h2 className="text-lg font-semibold text-slate-900">{t('empty.detail')}</h2>
        <Link
          href={'/persons'}
          className="mt-4 px-4 py-2 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 transition-colors"
        >
          {t('backToList')}
        </Link>
      </div>
    );
  }

  const fullName = `${person.firstName} ${person.lastName}`;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center gap-4">
        <Link
          href={'/persons'}
          className="p-2 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
          aria-label={t('backToList')}
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M10.5 19.5 3 12m0 0 7.5-7.5M3 12h18" />
          </svg>
        </Link>
        <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
          {editing ? t('editTitle') : t('detailTitle')}
        </h1>
      </div>

      {deleteError != null && <DeleteBlockedNotice error={deleteError} fallback={t('detail.deleteError')} />}

      {/* Delete confirmation */}
      {deleteConfirm && (
        <div className="p-4 rounded-lg bg-red-50 border border-red-200 flex flex-col sm:flex-row items-start sm:items-center gap-3">
          <p className="text-sm text-red-700 flex-1">{t('detail.deleteConfirm')}</p>
          <div className="flex gap-2">
            <button
              onClick={handleDelete}
              className="px-4 py-2 rounded-lg bg-red-600 text-white text-sm font-medium hover:bg-red-700 transition-colors"
            >
              {tCommon('confirm')}
            </button>
            <button
              onClick={() => setDeleteConfirm(false)}
              className="px-4 py-2 rounded-lg border border-slate-200 text-slate-700 text-sm font-medium hover:bg-slate-50 transition-colors"
            >
              {tCommon('cancel')}
            </button>
          </div>
        </div>
      )}

      {editing ? (
        <PersonForm
          mode="edit"
          personId={person.id}
          initialData={toFormData(person)}
          onSuccess={() => {
            setEditing(false);
            loadPerson();
          }}
          onCancel={() => setEditing(false)}
        />
      ) : (
        <div className="space-y-6 w-full max-w-2xl">
          <DeletedNotice deletedAt={person.deletedAt} deletedBy={person.deletedBy} />
          {/* Person summary card */}
          <div className="bg-white rounded-xl border border-slate-200 p-5">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-4">
                <div className="w-14 h-14 rounded-full bg-brand-100 text-brand-700 flex items-center justify-center text-lg font-bold shrink-0">
                  {person.firstName.charAt(0)}{person.lastName.charAt(0)}
                </div>
                <div className="space-y-1">
                  <h2 className="text-xl font-bold text-slate-900">{fullName}</h2>
                  {(person.cuit || !canReadDocument) && (
                    <p className="text-sm text-slate-500 tabular-nums">{person.cuit || '—'}</p>
                  )}
                  {person.email && (
                    <p className="text-sm text-slate-600">{person.email}</p>
                  )}
                  {person.phone && (
                    <p className="text-sm text-slate-500">{person.phone}</p>
                  )}
                </div>
              </div>
              <div className="flex gap-2 shrink-0">
                {canEdit && (
                  <button
                    onClick={() => setEditing(true)}
                    className="px-4 py-2 rounded-lg bg-brand-500 text-white text-sm font-medium hover:bg-brand-600 transition-colors"
                  >
                    {t('detail.edit')}
                  </button>
                )}
                {canDelete && (
                  <button
                    onClick={() => setDeleteConfirm(true)}
                    className="px-4 py-2 rounded-lg border border-red-200 text-red-600 text-sm font-medium hover:bg-red-50 transition-colors"
                  >
                    {tCommon('delete')}
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Secciones de la ficha */}
          <div role="tablist" aria-label={tTabs('label')} className="flex flex-wrap gap-1 bg-slate-100 rounded-lg p-1 w-fit">
            {(['data', 'accounts', 'powers', 'lessorships'] as const).map((id) => (
              <button
                key={id}
                role="tab"
                id={`person-tab-${id}`}
                aria-selected={tab === id}
                aria-controls="person-tabpanel"
                onClick={() => setTab(id)}
                className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${
                  tab === id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tTabs(id)}
              </button>
            ))}
          </div>

          <div role="tabpanel" id="person-tabpanel" aria-labelledby={`person-tab-${tab}`} className="space-y-6">
            {tab === 'accounts' && (
              <ReadGate resource="persons.bankAccounts">
                <PersonBankAccounts personId={person.id} canEdit={canEdit} />
              </ReadGate>
            )}
            {tab === 'powers' && <PersonPowers personId={person.id} canEdit={canEdit} />}
            {tab === 'lessorships' && <PersonLessorships personId={person.id} />}
            {tab === 'data' && (
              <>
          {/* Fiscal info */}
          {(person.personType || person.dni || person.address || person.maritalStatus || person.nationality || person.payoutMethod) && (
            <div className="bg-white rounded-xl border border-slate-200 p-5">
              <h3 className="text-base font-semibold text-slate-900 pb-2 mb-3 border-b border-slate-100">
                {t('form.partyData')}
              </h3>
              <dl className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                {([
                  ['personType', person.personType ? t(`personTypes.${person.personType}`) : null],
                  ['dni', person.dni || (canReadDocument ? null : '—')],
                  ['address', person.address],
                  ['maritalStatus', person.maritalStatus],
                  ['nationality', person.nationality],
                  ['payoutMethod', person.payoutMethod ? t(`payoutMethods.${person.payoutMethod}`) : null],
                ] as const).filter(([, value]) => value).map(([key, value]) => (
                  <div key={key}>
                    <dt className="text-xs text-slate-500">{t(`form.${key}`)}</dt>
                    <dd className="text-sm font-medium text-slate-900">{value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}

          {(person.fiscalCondition || (person.bankAccounts?.length ?? 0) > 0) && (
            <div className="bg-white rounded-xl border border-slate-200 p-5">
              <h3 className="text-base font-semibold text-slate-900 pb-2 mb-3 border-b border-slate-100">
                {t('form.fiscalData')} / {t('form.bankingData')}
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                {person.fiscalCondition && (
                  <div>
                    <p className="text-xs text-slate-500">{t('form.fiscalCondition')}</p>
                    <p className="text-sm font-medium text-slate-900">
                      {t(`fiscalConditions.${person.fiscalCondition}`)}
                    </p>
                  </div>
                )}
                {person.bankAccounts?.map((account) => (
                  <Fragment key={account.id}>
                    {account.bankName && (
                      <div>
                        <p className="text-xs text-slate-500">{t('form.bankName')} ({account.currency})</p>
                        <p className="text-sm font-medium text-slate-900">{account.bankName}</p>
                      </div>
                    )}
                    {account.cbu && (
                      <div>
                        <p className="text-xs text-slate-500">{t('form.cbu')} ({account.currency})</p>
                        <p className="text-sm font-medium text-slate-900 tabular-nums">{account.cbu}</p>
                      </div>
                    )}
                    {account.alias && (
                      <div>
                        <p className="text-xs text-slate-500">{t('form.bankAlias')} ({account.currency})</p>
                        <p className="text-sm font-medium text-slate-900">{account.alias}</p>
                      </div>
                    )}
                  </Fragment>
                ))}
              </div>
            </div>
          )}

          {/* Notes */}
          {person.notes && (
            <div className="bg-white rounded-xl border border-slate-200 p-5">
              <h3 className="text-base font-semibold text-slate-900 pb-2 mb-3 border-b border-slate-100">
                {t('form.notes')}
              </h3>
              <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">{person.notes}</p>
            </div>
          )}

          {/* Roles */}
          <RoleSection
            personId={person.id}
            roles={person.roles || []}
            onRolesChange={(roles) => setPerson((prev) => prev ? { ...prev, roles } : null)}
            canEdit={canEdit}
          />

          {/* Consentimiento de mensajes por mail y WhatsApp */}
          <PersonConsents personId={person.id} />

          {/* Documents */}
          <DocumentsSection
            personId={person.id}
            documents={person.documents || []}
            onDocumentsChange={(documents) => setPerson((prev) => prev ? { ...prev, documents } : null)}
            canEdit={canEdit}
          />

          {/* Scoring — Admin/Gerente only */}
          {canScore && (
            <ScoringSection personId={person.id} readOnly={deleted} />
          )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
