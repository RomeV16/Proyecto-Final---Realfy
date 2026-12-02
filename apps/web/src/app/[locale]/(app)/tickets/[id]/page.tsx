'use client';

import { useTranslations } from 'next-intl';
import { useParams } from 'next/navigation';
import { Link } from '@/i18n/navigation';
import { useState, useEffect, useCallback, useRef } from 'react';
import { apiClient, ApiRequestError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { TicketStatus, ticketTransitionBlock, TICKET_IMAGE_TYPES, TICKET_IMAGE_MAX_BYTES } from '@realfy/shared';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Reveal } from '@/components/ui/reveal';
import { Spinner } from '@/components/ui/spinner';
import { formatDateTime } from '@/lib/format';
import { useCan } from '@/lib/permissions';
import { attachmentLinks } from '@/lib/file-url';
import { RepairSection } from '@/components/tickets/repair-section';
import { msSince, useElapsedText } from '@/components/tickets/elapsed';
import type { RepairTicket } from '@/lib/ticket-repairs';
import { DeletedMark } from '@/components/ui/deleted-mark';
import { roleLabels } from '@/lib/user-roles';
import { useErrorText } from '@/lib/use-error-text';
import { useApiErrorTranslator } from '@/lib/use-error-text';

/* ──────────── Types ──────────── */

interface Party {
  id: string;
  firstName: string;
  lastName: string;
  email?: string;
  deletedAt?: string | null;
}

interface Attachment {
  id: string;
  /** Los adjuntos nuevos van cifrados (`fileId`) y no tienen dirección; los anteriores todavía la conservan. */
  url?: string | null;
  thumbnailUrl?: string | null;
  fileId?: string | null;
  thumbFileId?: string | null;
}

interface TicketComment {
  id: string;
  content: string;
  createdAt: string;
  user?: Party | null;
  person?: Party | null;
  /** Nota interna: el inquilino no la ve. */
  internalNote?: boolean;
  attachments?: Attachment[];
}

interface TicketDetail {
  id: string;
  title: string;
  description?: string | null;
  status: string;
  priority: string;
  slaDeadline?: string | null;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string | null;
  closedAt?: string | null;
  property?: { id: string; title: string; street?: string; number?: string; city?: string; deletedAt?: string | null } | null;
  category?: { id: string; name: string } | null;
  createdBy?: Party | null;
  createdByPerson?: Party | null;
  assignedTo?: Party | null;
  provider?: Party | null;
  providerNotes?: string | null;
  visibleToTenant?: boolean;
  comments: TicketComment[];
  validTransitions: string[];
}

type TicketWithRepair = TicketDetail & RepairTicket;

interface ProviderOption {
  id: string;
  firstName: string;
  lastName: string;
  providerProfile?: { rubros?: string[]; coverageZones?: string[] } | null;
}

interface UserOption {
  id: string;
  firstName: string;
  lastName: string;
  role: string;
  /** Todos sus roles (la API los manda desde los roles múltiples). */
  roles?: string[];
}

/* ──────────── Helpers ──────────── */

function statusVariant(status: string): 'success' | 'danger' | 'warning' | 'info' | 'neutral' {
  switch (status) {
    case TicketStatus.Resuelto:
    case TicketStatus.Cerrado:
    case TicketStatus.TrabajoRealizado:
      return 'success';
    case TicketStatus.Cancelado:
      return 'danger';
    case TicketStatus.Abierto:
    case TicketStatus.Reabierto:
      return 'warning';
    default:
      return 'info';
  }
}

function priorityVariant(priority: string): 'danger' | 'warning' | 'info' | 'neutral' {
  switch (priority) {
    case 'Urgente':
      return 'danger';
    case 'Alta':
      return 'warning';
    case 'Media':
      return 'info';
    default:
      return 'neutral';
  }
}



function partyName(p?: Party | null): string {
  if (!p) return '—';
  return `${p.firstName} ${p.lastName}`;
}


/* ──────────── Detail Row ──────────── */

function DetailRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <p className="micro text-[var(--color-muted)]">{label}</p>
      <p className="text-sm font-medium text-[var(--color-text)] mt-0.5">{value}</p>
    </div>
  );
}

/* ──────────── Page ──────────── */

export default function TicketDetailPage() {
  const t = useTranslations('tickets');
  const errorText = useErrorText();
  const tRoles = useTranslations('users.roles');
  const translateCode = useApiErrorTranslator();
  const params = useParams();
  const { user } = useAuth();
  const ticketId = params.id as string;

  const canManage = useCan('tickets.manage');

  const [ticket, setTicket] = useState<TicketWithRepair | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const elapsed = useElapsedText();

  // Transition state
  const [transitioning, setTransitioning] = useState('');
  const [actionError, setActionError] = useState('');

  // Provider state
  const [providers, setProviders] = useState<ProviderOption[]>([]);
  const [providersLoaded, setProvidersLoaded] = useState(false);
  const [selectedProvider, setSelectedProvider] = useState('');
  const [providerNotes, setProviderNotes] = useState('');
  const [assigning, setAssigning] = useState(false);

  // Assignee state
  const [users, setUsers] = useState<UserOption[]>([]);
  const [selectedUser, setSelectedUser] = useState('');
  const [reassigning, setReassigning] = useState(false);
  const [usersFailed, setUsersFailed] = useState(false);

  // Comment state
  const [newComment, setNewComment] = useState('');
  const [internalNote, setInternalNote] = useState(true);
  const [savingVisibility, setSavingVisibility] = useState(false);
  const [postingComment, setPostingComment] = useState(false);
  const [commentError, setCommentError] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState('');
  const photoInput = useRef<HTMLInputElement>(null);

  const loadTicket = useCallback(async () => {
    try {
      const data = await apiClient<TicketWithRepair>(`/tickets/${ticketId}`);
      setTicket(data);
      setLoadFailed(false);
    } catch (err) {
      if (err instanceof ApiRequestError && err.statusCode === 404) setNotFound(true);
      else setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, [ticketId]);

  useEffect(() => {
    void loadTicket();
  }, [loadTicket]);

  async function loadProviders() {
    setProvidersLoaded(true);
    try {
      const list = await apiClient<ProviderOption[]>(`/providers/for-ticket/${ticketId}`);
      setProviders(Array.isArray(list) ? list : []);
    } catch {
      setProviders([]);
    }
  }

  /* Usuarios a quienes se puede asignar: los ofrece el propio módulo de tickets, así que
     también los ve quien gestiona tickets sin poder listar el equipo. */
  const loadUsers = useCallback(async () => {
    try {
      const list = await apiClient<UserOption[]>('/tickets/assignable-users');
      setUsers(Array.isArray(list) ? list : []);
      setUsersFailed(false);
    } catch {
      setUsers([]);
      setUsersFailed(true);
    }
  }, []);

  useEffect(() => {
    if (canManage) void loadUsers();
  }, [canManage, loadUsers]);

  /** Mensaje de un error de la API: el traducido por su código si lo hay, si no el que trae. */
  function apiText(err: ApiRequestError): string {
    const code = err.errorCode;
    if (code && t.has(`detail.errors.${code}`)) return t(`detail.errors.${code}`);
    return translateCode(code, err.body) ?? err.message;
  }

  async function handleReassign() {
    if (!selectedUser) return;
    setReassigning(true);
    setActionError('');
    try {
      await apiClient(`/tickets/${ticketId}`, {
        method: 'PATCH',
        body: JSON.stringify({ assignedToUserId: selectedUser }),
      });
      setSelectedUser('');
      await loadTicket();
    } catch (err) {
      if (err instanceof ApiRequestError) setActionError(apiText(err));
      else setActionError(t('detail.reassignError'));
    } finally {
      setReassigning(false);
    }
  }

  async function handleVisibility(visible: boolean) {
    setSavingVisibility(true);
    setActionError('');
    try {
      await apiClient(`/tickets/${ticketId}`, {
        method: 'PATCH',
        body: JSON.stringify({ visibleToTenant: visible }),
      });
      await loadTicket();
    } catch (err) {
      setActionError(errorText(err, t('detail.visibilityError')));
    } finally {
      setSavingVisibility(false);
    }
  }

  async function handleTransition(status: string) {
    setTransitioning(status);
    setActionError('');
    try {
      await apiClient(`/tickets/${ticketId}/transition`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      });
      await loadTicket();
    } catch (err) {
      if (err instanceof ApiRequestError) setActionError(apiText(err));
      else setActionError(t('detail.transitionError'));
    } finally {
      setTransitioning('');
    }
  }

  async function handleAssignProvider() {
    if (!selectedProvider) return;
    setAssigning(true);
    setActionError('');
    try {
      const payload: Record<string, unknown> = { providerId: selectedProvider };
      if (providerNotes.trim()) payload.providerNotes = providerNotes.trim();
      await apiClient(`/tickets/${ticketId}/assign-provider`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setSelectedProvider('');
      setProviderNotes('');
      await loadTicket();
    } catch (err) {
      if (err instanceof ApiRequestError) setActionError(apiText(err));
      else setActionError(t('provider.assignError'));
    } finally {
      setAssigning(false);
    }
  }

  function clearPhoto() {
    if (photoPreview) URL.revokeObjectURL(photoPreview);
    setPhoto(null);
    setPhotoPreview('');
    if (photoInput.current) photoInput.current.value = '';
  }

  function handlePickPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!TICKET_IMAGE_TYPES.includes(file.type)) {
      clearPhoto();
      setCommentError(t('timeline.photoTypeError'));
      return;
    }
    if (file.size > TICKET_IMAGE_MAX_BYTES) {
      clearPhoto();
      setCommentError(t('timeline.photoSizeError'));
      return;
    }
    if (photoPreview) URL.revokeObjectURL(photoPreview);
    setCommentError('');
    setPhoto(file);
    setPhotoPreview(URL.createObjectURL(file));
  }

  async function handlePostComment(e: React.FormEvent) {
    e.preventDefault();
    const text = newComment.trim() || (photo ? t('timeline.photoOnlyComment') : '');
    if (!text) return;
    setPostingComment(true);
    setCommentError('');
    try {
      const internal = internalNote || !ticket?.visibleToTenant;
      if (photo) {
        const form = new FormData();
        form.append('content', text);
        form.append('internalNote', String(internal));
        form.append('file', photo);
        await apiClient(`/tickets/${ticketId}/comments`, { method: 'POST', body: form });
      } else {
        await apiClient(`/tickets/${ticketId}/comments`, {
          method: 'POST',
          body: JSON.stringify({ content: text, internalNote: internal }),
        });
      }
      setNewComment('');
      setInternalNote(true);
      clearPhoto();
      await loadTicket();
    } catch (err) {
      if (err instanceof ApiRequestError) setCommentError(apiText(err));
      else setCommentError(t('timeline.commentError'));
    } finally {
      setPostingComment(false);
    }
  }

  /* ── Loading / Not found ── */

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Spinner className="h-8 w-8 text-brand-500" />
      </div>
    );
  }

  if (!ticket && loadFailed && !notFound) {
    return (
      <div className="flex flex-col items-center justify-center gap-4 py-16 text-center">
        <p className="max-w-sm text-sm text-[var(--color-muted)]">{t('detail.loadError')}</p>
        <div className="flex gap-2">
          <Button
            variant="primary"
            onClick={() => {
              setLoading(true);
              void loadTicket();
            }}
          >
            {t('detail.retry')}
          </Button>
          <Link href={'/tickets'}>
            <Button variant="secondary">{t('backToList')}</Button>
          </Link>
        </div>
      </div>
    );
  }

  if (notFound || !ticket) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <div className="w-16 h-16 rounded-2xl bg-slate-100 flex items-center justify-center mb-4">
          <svg className="w-8 h-8 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m9-.75a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9 3.75h.008v.008H12v-.008Z" />
          </svg>
        </div>
        <h2 className="h3">{t('empty.detail')}</h2>
        <Link href={'/tickets'} className="mt-4">
          <Button variant="secondary">{t('backToList')}</Button>
        </Link>
      </div>
    );
  }

  const propertyLabel = ticket.property ? (
    <>
      {ticket.property.title}
      <DeletedMark deletedAt={ticket.property.deletedAt} href={`/properties/${ticket.property.id}`} />
      {[ticket.property.street, ticket.property.city].filter(Boolean).map((part) => ` · ${part}`)}
    </>
  ) : (
    '—'
  );

  const isClosed = ([TicketStatus.Resuelto, TicketStatus.Cerrado, TicketStatus.Cancelado] as string[]).includes(
    ticket.status,
  );
  // Solo los destinos que el cambio de estado genérico admite hoy: los de presupuesto van
  // por su flujo, y proveedor o autorización se ofrecen cuando el ticket ya tiene lo que piden.
  const genericTransitions = ticket.validTransitions.filter(
    (status) => !ticketTransitionBlock(status as TicketStatus, ticket),
  );
  const deadlineMs = ticket.slaDeadline ? msSince(ticket.slaDeadline) : null;
  const deadlineOverdue = deadlineMs != null && deadlineMs > 0 && !isClosed;

  return (
    <div className="space-y-6 max-w-5xl">
      {/* Header */}
      <div className="flex items-center gap-4">
        <Link
          href={'/tickets'}
          className="p-2 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
          aria-label={t('backToList')}
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M10.5 19.5 3 12m0 0 7.5-7.5M3 12h18" />
          </svg>
        </Link>
        <div>
          <p className="eyebrow">{t('detail.title')}</p>
          <h1 className="h2">{ticket.title}</h1>
        </div>
      </div>

      {actionError && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm">
          {actionError}
        </div>
      )}

      {/* Summary card */}
      <Reveal>
        <div className="card-lux p-6 space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={statusVariant(ticket.status)}>{t(`statuses.${ticket.status}`)}</Badge>
            <Badge variant={priorityVariant(ticket.priority)}>{t(`priorities.${ticket.priority}`)}</Badge>
            <Badge variant={ticket.visibleToTenant ? 'info' : 'neutral'}>
              {ticket.visibleToTenant ? t('detail.visibleToTenant') : t('detail.internalShort')}
            </Badge>
          </div>
          <p className="text-xs text-[var(--color-muted)]">
            {ticket.visibleToTenant ? t('detail.visibleTicket') : t('detail.internalTicket')}
          </p>
          {canManage && (
            <label className="flex items-center gap-2 text-sm text-[var(--color-text)]">
              <input
                type="checkbox"
                checked={!!ticket.visibleToTenant}
                disabled={savingVisibility}
                onChange={(e) => void handleVisibility(e.target.checked)}
              />
              {t('detail.visibilityToggle')}
            </label>
          )}

          {ticket.description && (
            <p className="text-sm text-[var(--color-text)] leading-relaxed whitespace-pre-wrap">
              {ticket.description}
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[var(--color-border)]">
            <DetailRow label={t('detail.property')} value={propertyLabel} />
            <DetailRow label={t('detail.category')} value={ticket.category?.name || t('card.noCategory')} />
            <DetailRow label={t('detail.createdBy')} value={partyName(ticket.createdBy || ticket.createdByPerson)} />
            <DetailRow
              label={t('detail.assignedTo')}
              value={ticket.assignedTo ? partyName(ticket.assignedTo) : t('card.noAssignee')}
            />
            <DetailRow
              label={t('detail.slaDeadline')}
              value={
                ticket.slaDeadline && deadlineMs != null ? (
                  <>
                    {formatDateTime(ticket.slaDeadline, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    {!isClosed && (
                      <span
                        className={
                          deadlineOverdue
                            ? 'ml-2 font-medium text-[var(--color-danger)]'
                            : 'ml-2 font-normal text-[var(--color-muted)]'
                        }
                      >
                        {deadlineOverdue
                          ? t('detail.slaOverdue', { time: elapsed(deadlineMs) })
                          : t('detail.slaRemaining', { time: elapsed(deadlineMs) })}
                      </span>
                    )}
                  </>
                ) : (
                  '—'
                )
              }
            />
            <DetailRow label={t('detail.createdAt')} value={formatDateTime(ticket.createdAt, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })} />
          </div>
        </div>
      </Reveal>

      {/* Reparación: autorización, presupuestos, pago al proveedor e imputación */}
      <RepairSection ticket={ticket} onChanged={() => void loadTicket()} />

      {/* Responsable */}
      {canManage && (
        <Reveal>
          <div className="card-lux space-y-4 p-6">
            <div>
              <p className="eyebrow">{t('detail.assignedTo')}</p>
              <h2 className="h3">
                {ticket.assignedTo ? partyName(ticket.assignedTo) : t('card.noAssignee')}
              </h2>
            </div>

            {users.length === 0 ? (
              <p className="text-sm text-[var(--color-muted)]">
                {usersFailed ? t('detail.usersError') : t('detail.noUsers')}
              </p>
            ) : (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <select
                  aria-label={t('detail.reassignPlaceholder')}
                  value={selectedUser}
                  onChange={(e) => setSelectedUser(e.target.value)}
                  className="h-11 flex-1 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] px-3.5 text-sm text-[var(--color-text)] focus:border-brand-500 focus:outline-none"
                >
                  <option value="">{t('detail.reassignPlaceholder')}</option>
                  {users
                    .filter((u) => u.id !== ticket.assignedTo?.id)
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.firstName} {u.lastName} · {roleLabels(u, tRoles).join(', ')}
                      </option>
                    ))}
                </select>
                <Button
                  variant="secondary"
                  onClick={handleReassign}
                  disabled={!selectedUser || reassigning}
                  aria-busy={reassigning}
                  className="shrink-0"
                >
                  {reassigning ? (
                    <>
                      <span aria-hidden="true">…</span>
                      <span className="sr-only">{t('detail.reassigning')}</span>
                    </>
                  ) : (
                    t('detail.reassign')
                  )}
                </Button>
              </div>
            )}
          </div>
        </Reveal>
      )}

      {/* Status transitions */}
      {canManage && (
        <Reveal>
          <div className="card-lux p-6 space-y-4">
            <div>
              <p className="eyebrow">{t('detail.transition')}</p>
              <h2 className="h3">{t('detail.transitionQuestion')}</h2>
            </div>
            {genericTransitions.length === 0 ? (
              <p className="text-sm text-[var(--color-muted)]">
                {ticket.validTransitions.length === 0 ? t('detail.noTransitions') : t('detail.guidedHint')}
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {genericTransitions.map((status) => (
                  <Button
                    key={status}
                    variant="secondary"
                    size="sm"
                    disabled={!!transitioning}
                    aria-busy={transitioning === status}
                    onClick={() => handleTransition(status)}
                  >
                    {transitioning === status ? (
                      <>
                        <span aria-hidden="true">…</span>
                        <span className="sr-only">{t('detail.changingTo', { status: t(`statuses.${status}`) })}</span>
                      </>
                    ) : (
                      t(`statuses.${status}`)
                    )}
                  </Button>
                ))}
              </div>
            )}
            {genericTransitions.length > 0 && genericTransitions.length < ticket.validTransitions.length && (
              <p className="text-xs text-[var(--color-muted)]">{t('detail.guidedHint')}</p>
            )}
          </div>
        </Reveal>
      )}

      {/* Provider */}
      <Reveal>
        <div className="card-lux p-6 space-y-4">
          <div>
            <p className="eyebrow">{t('provider.title')}</p>
            <h2 className="h3">{ticket.provider ? t('provider.assignedTitle') : t('provider.assign')}</h2>
          </div>

          {ticket.provider ? (
            <div className="space-y-1">
              <p className="text-sm font-medium text-[var(--color-text)]">
                {partyName(ticket.provider)}
                <DeletedMark deletedAt={ticket.provider.deletedAt} href={`/providers/${ticket.provider.id}`} />
              </p>
              <p className="micro text-[var(--color-muted)]">{t('provider.assigned')}</p>
              {ticket.providerNotes && (
                <p className="text-sm text-[var(--color-text)] mt-2 whitespace-pre-wrap">
                  {ticket.providerNotes}
                </p>
              )}
            </div>
          ) : canManage ? (
            <div className="space-y-3">
              {!providersLoaded ? (
                <Button variant="secondary" size="sm" onClick={loadProviders} type="button">
                  {t('provider.search')}
                </Button>
              ) : providers.length === 0 ? (
                <p className="text-sm text-[var(--color-muted)]">{t('provider.noProviders')}</p>
              ) : (
                <>
                  <select
                    aria-label={t('provider.assignPlaceholder')}
                    value={selectedProvider}
                    onChange={(e) => setSelectedProvider(e.target.value)}
                    className="h-11 w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-3.5 text-sm text-[var(--color-text)] focus:outline-none focus:border-brand-500 focus:ring-4 focus:ring-[color-mix(in_srgb,var(--color-brand-500)_15%,transparent)]"
                  >
                    <option value="">{t('provider.assignPlaceholder')}</option>
                    {providers.map((p) => {
                      const rubros = p.providerProfile?.rubros ?? [];
                      return (
                        <option key={p.id} value={p.id}>
                          {p.firstName} {p.lastName}
                          {rubros.length > 0 ? ` · ${rubros.join(', ')}` : ''}
                        </option>
                      );
                    })}
                  </select>
                  <textarea
                    aria-label={t('provider.notes')}
                    value={providerNotes}
                    onChange={(e) => setProviderNotes(e.target.value)}
                    placeholder={t('provider.notesPlaceholder')}
                    rows={2}
                    className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-3.5 py-2.5 text-sm text-[var(--color-text)] placeholder:text-[var(--color-muted)] focus:outline-none focus:border-brand-500 focus:ring-4 focus:ring-[color-mix(in_srgb,var(--color-brand-500)_15%,transparent)] resize-y"
                  />
                  <Button
                    variant="primary"
                    size="sm"
                    type="button"
                    disabled={!selectedProvider || assigning}
                    aria-busy={assigning}
                    onClick={handleAssignProvider}
                  >
                    {assigning ? (
                      <>
                        <span aria-hidden="true">…</span>
                        <span className="sr-only">{t('provider.assigning')}</span>
                      </>
                    ) : (
                      t('provider.assign')
                    )}
                  </Button>
                </>
              )}
            </div>
          ) : (
            <p className="text-sm text-[var(--color-muted)]">{t('provider.none')}</p>
          )}
        </div>
      </Reveal>

      {/* Activity / Comments */}
      <Reveal>
        <div className="card-lux p-6 space-y-4">
          <div>
            <p className="eyebrow">{t('timeline.title')}</p>
            <h2 className="h3">{t('timeline.addComment')}</h2>
          </div>

          {ticket.comments.length === 0 ? (
            <p className="text-sm text-[var(--color-muted)]">{t('timeline.noComments')}</p>
          ) : (
            <ul className="space-y-4">
              {ticket.comments.map((c) => (
                <li key={c.id} className="flex gap-3">
                  <div className="w-9 h-9 rounded-full bg-brand-100 text-brand-700 flex items-center justify-center text-xs font-bold shrink-0">
                    {(c.user?.firstName || c.person?.firstName || '?').charAt(0)}
                    {(c.user?.lastName || c.person?.lastName || '').charAt(0)}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-baseline gap-2">
                      <span className="text-sm font-medium text-[var(--color-text)]">
                        {partyName(c.user || c.person)}
                      </span>
                      <span className="micro text-[var(--color-muted)]">{formatDateTime(c.createdAt, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                      {c.user && (
                        <Badge variant={c.internalNote === false ? 'info' : 'warning'} size="sm">
                          {c.internalNote === false ? t('timeline.visibleBadge') : t('timeline.internalBadge')}
                        </Badge>
                      )}
                    </div>
                    <p className="text-sm text-[var(--color-text)] mt-0.5 whitespace-pre-wrap">{c.content}</p>
                    {c.attachments && c.attachments.length > 0 && (
                      <div className="flex flex-wrap gap-2 mt-2">
                        {c.attachments.map((a) => {
                          const { thumbSrc, openHref } = attachmentLinks(a);
                          if (!thumbSrc) return null;
                          return (
                            <a key={a.id} href={openHref ?? thumbSrc} target="_blank" rel="noopener noreferrer">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={thumbSrc}
                                alt={t('timeline.photo')}
                                className="w-20 h-20 object-cover rounded-lg border border-[var(--color-border)]"
                              />
                            </a>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}

          {canManage && (
            <form onSubmit={handlePostComment} className="space-y-3 pt-2 border-t border-[var(--color-border)]">
              {commentError && (
                <div className="p-2 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs">
                  {commentError}
                </div>
              )}
              <textarea
                value={newComment}
                onChange={(e) => setNewComment(e.target.value)}
                placeholder={t('timeline.commentPlaceholder')}
                rows={3}
                maxLength={10000}
                className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-3.5 py-2.5 text-sm text-[var(--color-text)] placeholder:text-[var(--color-muted)] focus:outline-none focus:border-brand-500 focus:ring-4 focus:ring-[color-mix(in_srgb,var(--color-brand-500)_15%,transparent)] resize-y"
              />
              <fieldset className="space-y-1.5">
                <legend className="micro text-[var(--color-muted)]">{t('timeline.visibility')}</legend>
                <label className="flex items-start gap-2 text-sm text-[var(--color-text)]">
                  <input
                    type="radio"
                    name="comment-visibility"
                    checked={internalNote || !ticket.visibleToTenant}
                    onChange={() => setInternalNote(true)}
                    className="mt-1"
                  />
                  <span>
                    {t('timeline.internalOption')}
                    <span className="block micro text-[var(--color-muted)]">{t('timeline.internalHint')}</span>
                  </span>
                </label>
                <label className="flex items-start gap-2 text-sm text-[var(--color-text)]">
                  <input
                    type="radio"
                    name="comment-visibility"
                    checked={!internalNote && !!ticket.visibleToTenant}
                    disabled={!ticket.visibleToTenant}
                    onChange={() => setInternalNote(false)}
                    className="mt-1"
                  />
                  <span>
                    {t('timeline.visibleOption')}
                    <span className="block micro text-[var(--color-muted)]">
                      {ticket.visibleToTenant ? t('timeline.visibleHint') : t('timeline.visibleDisabled')}
                    </span>
                  </span>
                </label>
              </fieldset>
              <input
                ref={photoInput}
                type="file"
                accept={TICKET_IMAGE_TYPES.join(',')}
                className="sr-only"
                tabIndex={-1}
                aria-label={t('timeline.attachPhoto')}
                data-testid="comment-photo-input"
                onChange={handlePickPhoto}
              />
              {photo && photoPreview && (
                <div className="flex items-center gap-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={photoPreview}
                    alt={t('timeline.photoPreview')}
                    className="h-16 w-16 rounded-lg border border-[var(--color-border)] object-cover"
                  />
                  <span className="min-w-0 truncate text-xs text-[var(--color-muted)]">{photo.name}</span>
                  <Button type="button" variant="ghost" size="sm" onClick={clearPhoto}>
                    {t('timeline.removePhoto')}
                  </Button>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" variant="primary" size="sm" disabled={(!newComment.trim() && !photo) || postingComment}>
                  {postingComment ? t('timeline.submitting') : t('timeline.submit')}
                </Button>
                <Button type="button" variant="secondary" size="sm" onClick={() => photoInput.current?.click()}>
                  {t('timeline.attachPhoto')}
                </Button>
              </div>
            </form>
          )}
        </div>
      </Reveal>
    </div>
  );
}
