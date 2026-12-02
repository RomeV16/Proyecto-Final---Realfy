'use client';

import { SubmittedDataBadge } from '@/components/leads/submitted-data-badge';
import { useTranslations } from 'next-intl';
import { Spinner } from '@/components/ui/spinner';
import { useParams } from 'next/navigation';
import { Link } from '@/i18n/navigation';
import { useAuth } from '@/lib/auth-context';
import { apiClient, ApiRequestError } from '@/lib/api-client';
import {
  InteractionType,
  VisitStatus,
  VisitOutcome,
  renderTemplate,
} from '@realfy/shared';
import { useState, useEffect, useCallback } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogFooter, DialogHeader } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { StatusBadge } from '@/components/ui/status-badge';
import { Icon } from '@/components/ui/icon';
import { EmptyState } from '@/components/ui/empty-state';
import { RowList } from '@/components/ui/card-grid';
import { EntityRow } from '@/components/ui/entity-card';
import { ListTransition, AnimatedList, StaggerItem, type ListState } from '@/components/ui/motion';
import { formatMoney, formatLocalDate, formatDateTime } from '@/lib/format';
import { msSince, useElapsedText } from '@/components/tickets/elapsed';
import { useCan } from '@/lib/permissions';
import { DeletedNotice } from '@/components/ui/deleted-notice';
import { RestoreButton, type RestoreResult } from '@/components/restore/restore-button';
import { RestoreSummary } from '@/components/restore/restore-summary';
import { ErrorNotice } from '@/components/ui/error-notice';
import { ReassignModal, ConvertModal, LoseModal, EditLeadModal, type UserOption } from '@/components/leads/lead-modals';

/* ──────────── Types ──────────── */

interface LeadDetail {
  id: string;
  tenantId: string;
  personId: string;
  pipelineId: string;
  currentStageId: string;
  propertyId?: string | null;
  assignedToUserId?: string | null;
  source: string;
  status: string;
  notes?: string | null;
  submittedName?: string | null;
  submittedPhone?: string | null;
  budget?: number | null;
  budgetCurrency: string;
  lostReason?: string | null;
  lastContactAt?: string | null;
  createdAt: string;
  updatedAt: string;
  person: {
    id: string;
    firstName: string;
    lastName: string;
    email?: string | null;
    phone?: string | null;
    deletedAt?: string | null;
  };
  pipeline: { id: string; name: string; type: string };
  currentStage: { id: string; name: string };
  /** La propiedad de interés; puede estar eliminada (el interés sigue vivo). */
  property?: { id: string; title: string; deletedAt?: string | null } | null;
  /** Interesado eliminado: la ficha se muestra solo para consulta. */
  deletedAt?: string | null;
  deletedBy?: { id: string; name: string } | null;
  assignedToUser?: {
    id: string;
    firstName: string;
    lastName: string;
    email: string;
  } | null;
}

interface Interaction {
  id: string;
  type: string;
  notes?: string | null;
  contactedBy?: string | null;
  occurredAt: string;
  user?: { firstName: string; lastName: string } | null;
}

interface Visit {
  id: string;
  scheduledAt: string;
  completedAt?: string | null;
  status: string;
  outcome?: string | null;
  notes?: string | null;
  conductedBy?: string | null;
  property?: {
    id: string;
    title?: string | null;
    street?: string | null;
    number?: string | null;
    city?: string | null;
  } | null;
  user?: { firstName: string; lastName: string } | null;
}

interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

interface EmailTemplate {
  id: string;
  name: string;
  subject: string;
  body: string;
  variables: string[];
  isActive: boolean;
}

/* ──────────── Helpers ──────────── */

/** Tamaño de página de las interacciones y las visitas de la ficha. */
const PAGE_SIZE = 50;

/** Variables que la API completa al enviar y que la vista previa no puede calcular. */
const RESOLVED_ON_SEND = ['direccion', 'precio'];

/**
 * Saludo del enlace de WhatsApp. Es un mensaje para el interesado, no un texto
 * de la interfaz: lo que sale a terceros va siempre en español, sea cual sea el
 * idioma de quien lo envía.
 */
function whatsappGreeting(name: string): string {
  return `Hola ${name}`;
}

function buildWhatsAppLink(phone: string, message: string): string {
  const cleanPhone = phone.replace(/\D/g, '');
  return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`;
}

const INTERACTION_ICON: Record<string, 'phone' | 'mail' | 'calendar' | 'edit'> = {
  Llamada: 'phone',
  Email: 'mail',
  WhatsApp: 'phone',
  Visita: 'calendar',
  Nota: 'edit',
};

function visitAddress(visit: Visit): string | undefined {
  if (!visit.property) return undefined;
  const p = visit.property;
  const parts = [p.street, p.number, p.city].filter(Boolean);
  return parts.length > 0 ? parts.join(' ') : (p.title ?? undefined);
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

/* ──────────── Main Page ──────────── */

export default function LeadDetailPage() {
  const t = useTranslations('interactions');
  const tLeads = useTranslations('leads');
  const tCommon = useTranslations('common');
  const elapsed = useElapsedText();

  /** "hace 3 horas" durante la primera semana; después, la fecha. */
  const formatRelativeTime = (dateStr: string): string => {
    const ms = msSince(dateStr);
    if (ms < 60_000) return t('leadDetail.justNow');
    if (ms < 7 * 86_400_000) return t('leadDetail.ago', { time: elapsed(ms) });
    return formatLocalDate(new Date(dateStr), 'numeric');
  };
  const params = useParams();
  const { user } = useAuth();
  const leadId = params.id as string;

  // ── Core state ──
  const [lead, setLead] = useState<LeadDetail | null>(null);
  const [interactions, setInteractions] = useState<Interaction[]>([]);
  const [visits, setVisits] = useState<Visit[]>([]);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [failure, setFailure] = useState<{ error: unknown; fallback: string } | null>(null);
  const [loadFailure, setLoadFailure] = useState<unknown>(null);
  const [interactionsTotal, setInteractionsTotal] = useState(0);
  const [visitsTotal, setVisitsTotal] = useState(0);
  const [loadingMore, setLoadingMore] = useState<'interactions' | 'visits' | null>(null);
  // Páginas ya traídas de cada lista (la primera llega con la ficha).
  const [pages, setPages] = useState({ interactions: 1, visits: 1 });
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // ── Modal state ──
  const [showInteractionModal, setShowInteractionModal] = useState(false);
  const [showVisitModal, setShowVisitModal] = useState(false);
  const [showUpdateVisitModal, setShowUpdateVisitModal] = useState(false);
  const [selectedVisit, setSelectedVisit] = useState<Visit | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // ── Send email state ──
  const [showSendEmailModal, setShowSendEmailModal] = useState(false);
  const [emailTemplates, setEmailTemplates] = useState<EmailTemplate[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [sendingEmail, setSendingEmail] = useState(false);
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [templatesError, setTemplatesError] = useState<unknown>(null);
  const [sendError, setSendError] = useState<unknown>(null);

  // ── Ficha: edición, reasignación y cierre ──
  const [showEdit, setShowEdit] = useState(false);
  const [showReassign, setShowReassign] = useState(false);
  const [showConvert, setShowConvert] = useState(false);
  const [showLose, setShowLose] = useState(false);
  const [assignable, setAssignable] = useState<UserOption[]>([]);

  // ── Interaction form ──
  const [interactionType, setInteractionType] = useState<string>(InteractionType.Llamada);
  const [interactionNotes, setInteractionNotes] = useState('');

  // ── Visit form ──
  const [visitScheduledAt, setVisitScheduledAt] = useState('');
  const [visitNotes, setVisitNotes] = useState('');

  // ── Update visit form ──
  const [visitStatus, setVisitStatus] = useState<string>(VisitStatus.Programada);
  const [visitOutcome, setVisitOutcome] = useState<string>('');

  // Un interesado eliminado se ve para consulta: sin acciones de edición.
  const canEdit = useCan('leads.manage') && !lead?.deletedAt;
  const canManageTemplates = useCan('emailTemplates.manage');
  const [restored, setRestored] = useState<RestoreResult | null>(null);
  const tRestore = useTranslations('restore');

  // ── Flash message auto-dismiss ──
  useEffect(() => {
    if (successMsg) {
      const timer = setTimeout(() => setSuccessMsg(null), 3000);
      return () => clearTimeout(timer);
    }
  }, [successMsg]);

  // ── Data fetching ──
  const loadData = useCallback(async () => {
    try {
      const [leadData, interactionsData, visitsData] = await Promise.all([
        apiClient<LeadDetail>(`/leads/${leadId}`),
        apiClient<PaginatedResponse<Interaction>>(`/leads/${leadId}/interactions?limit=${PAGE_SIZE}`),
        apiClient<PaginatedResponse<Visit>>(`/leads/${leadId}/visits?limit=${PAGE_SIZE}`),
      ]);
      setLead(leadData);
      setInteractions(interactionsData.items);
      setInteractionsTotal(interactionsData.total);
      setVisits(visitsData.items);
      setVisitsTotal(visitsData.total);
      setPages({ interactions: 1, visits: 1 });
      setFailure(null);
      setLoadFailure(null);
    } catch (err) {
      if (err instanceof ApiRequestError && err.statusCode === 404) {
        setNotFound(true);
      } else {
        setLoadFailure(err);
      }
    } finally {
      setLoading(false);
    }
  }, [leadId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // ── Handlers ──
  async function handleCreateInteraction() {
    setSubmitting(true);
    try {
      await apiClient(`/leads/${leadId}/interactions`, {
        method: 'POST',
        body: JSON.stringify({
          type: interactionType,
          notes: interactionNotes || undefined,
        }),
      });
      setShowInteractionModal(false);
      setInteractionType(InteractionType.Llamada);
      setInteractionNotes('');
      setSuccessMsg(t('success.interactionCreated'));
      await loadData();
    } catch (err) {
      setFailure({ error: err, fallback: t('errors.createFailed') });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateVisit() {
    setSubmitting(true);
    try {
      await apiClient(`/leads/${leadId}/visits`, {
        method: 'POST',
        body: JSON.stringify({
          scheduledAt: new Date(visitScheduledAt).toISOString(),
          propertyId: lead?.propertyId || undefined,
          notes: visitNotes || undefined,
        }),
      });
      setShowVisitModal(false);
      setVisitScheduledAt('');
      setVisitNotes('');
      setSuccessMsg(t('success.visitCreated'));
      await loadData();
    } catch (err) {
      setFailure({ error: err, fallback: t('errors.visitCreateFailed') });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleUpdateVisit() {
    if (!selectedVisit) return;
    setSubmitting(true);
    try {
      const body: Record<string, string> = { status: visitStatus };
      if (visitStatus === VisitStatus.Completada && visitOutcome) {
        body.outcome = visitOutcome;
      }
      await apiClient(`/leads/${leadId}/visits/${selectedVisit.id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      setShowUpdateVisitModal(false);
      setSelectedVisit(null);
      setSuccessMsg(t('success.visitUpdated'));
      await loadData();
    } catch (err) {
      setFailure({ error: err, fallback: t('errors.visitUpdateFailed') });
    } finally {
      setSubmitting(false);
    }
  }

  /** Trae la página siguiente de interacciones o visitas y la agrega a lo que ya se ve. */
  async function loadMore(kind: 'interactions' | 'visits') {
    setLoadingMore(kind);
    try {
      if (kind === 'interactions') {
        const next = pages.interactions + 1;
        const more = await apiClient<PaginatedResponse<Interaction>>(`/leads/${leadId}/interactions?limit=${PAGE_SIZE}&page=${next}`);
        setInteractions((prev) => [...prev, ...more.items]);
        setPages((prev) => ({ ...prev, interactions: next }));
      } else {
        const next = pages.visits + 1;
        const more = await apiClient<PaginatedResponse<Visit>>(`/leads/${leadId}/visits?limit=${PAGE_SIZE}&page=${next}`);
        setVisits((prev) => [...prev, ...more.items]);
        setPages((prev) => ({ ...prev, visits: next }));
      }
    } catch (err) {
      setFailure({ error: err, fallback: t('loadMoreError') });
    } finally {
      setLoadingMore(null);
    }
  }

  async function openReassign() {
    setShowReassign(true);
    try {
      const list = await apiClient<UserOption[] | { items?: UserOption[] }>('/leads/assignable-users');
      setAssignable(Array.isArray(list) ? list : (list.items ?? []));
    } catch (err) {
      setShowReassign(false);
      setFailure({ error: err, fallback: t('assignableError') });
    }
  }

  function openUpdateVisit(visit: Visit) {
    setSelectedVisit(visit);
    setVisitStatus(visit.status);
    setVisitOutcome(visit.outcome || '');
    setShowUpdateVisitModal(true);
  }

  async function loadEmailTemplates() {
    setTemplatesLoading(true);
    setTemplatesError(null);
    try {
      const data = await apiClient<PaginatedResponse<EmailTemplate>>('/email-templates?limit=100&isActive=true');
      setEmailTemplates(data.items);
    } catch (err) {
      setEmailTemplates([]);
      setTemplatesError(err);
    } finally {
      setTemplatesLoading(false);
    }
  }

  async function openSendEmailModal() {
    setShowSendEmailModal(true);
    setSelectedTemplateId('');
    setSendError(null);
    await loadEmailTemplates();
  }

  // Arma el mapa de variables a partir del lead actual, para la vista previa
  function buildVariableMap(): Record<string, string> {
    if (!lead) return {};
    const vars: Record<string, string> = {};
    if (lead.person.firstName) vars.nombre = lead.person.firstName;
    if (lead.person.lastName) vars.apellido = lead.person.lastName;
    if (lead.person.firstName && lead.person.lastName) {
      vars.nombreCompleto = `${lead.person.firstName} ${lead.person.lastName}`;
    }
    if (lead.person.email) vars.email = lead.person.email;
    if (lead.person.phone) vars.telefono = lead.person.phone;
    if (lead.property?.title) vars.propiedad = lead.property.title;
    if (lead.pipeline) vars.pipeline = lead.pipeline.name;
    if (lead.currentStage) vars.etapa = lead.currentStage.name;
    if (lead.assignedToUser) {
      vars.agente = `${lead.assignedToUser.firstName} ${lead.assignedToUser.lastName}`;
    }
    return vars;
  }

  const selectedTemplate = emailTemplates.find((tmpl) => tmpl.id === selectedTemplateId);
  const variableMap = buildVariableMap();
  const previewSubjectEmail = selectedTemplate ? renderTemplate(selectedTemplate.subject, variableMap) : '';
  const previewBodyEmail = selectedTemplate ? renderTemplate(selectedTemplate.body, variableMap) : '';

  async function handleSendEmail() {
    if (!selectedTemplateId || !lead?.person.email) return;
    setSendingEmail(true);
    setSendError(null);
    try {
      await apiClient(`/leads/${leadId}/send-email`, {
        method: 'POST',
        body: JSON.stringify({
          templateId: selectedTemplateId,
          leadId,
          to: lead.person.email,
        }),
      });
      setShowSendEmailModal(false);
      setSuccessMsg(t('sent'));
      await loadData();
    } catch (err) {
      // El diálogo queda abierto con el motivo (envío apagado, sin configurar, rechazado) para no perder lo elegido.
      setSendError(err);
    } finally {
      setSendingEmail(false);
    }
  }

  // ── Timeline fusionado ──
  type TimelineEntry =
    | { kind: 'interaction'; date: string; item: Interaction }
    | { kind: 'visit'; date: string; item: Visit };

  const timeline: TimelineEntry[] = [
    ...interactions.map((i) => ({ kind: 'interaction', date: i.occurredAt, item: i }) as TimelineEntry),
    ...visits.map((v) => ({ kind: 'visit', date: v.scheduledAt, item: v }) as TimelineEntry),
  ].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  const timelineState: ListState = timeline.length === 0 ? 'empty' : 'ready';

  // ── Loading ──
  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Spinner className="h-8 w-8 text-brand-500" />
      </div>
    );
  }

  // ── Falló la carga: se avisa y se ofrece reintentar, no se confunde con "no existe" ──
  if (!lead && !notFound && loadFailure != null) {
    return (
      <div className="max-w-3xl space-y-4">
        <ErrorNotice
          error={loadFailure}
          fallback={t('leadDetail.loadError')}
          onRetry={() => {
            setLoading(true);
            void loadData();
          }}
        />
        <Link href={'/leads'}>
          <Button variant="secondary">{t('leadDetail.back')}</Button>
        </Link>
      </div>
    );
  }

  // ── Not found ──
  if (notFound || !lead) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <div className="w-16 h-16 rounded-2xl bg-slate-100 flex items-center justify-center mb-4">
          <Icon name="alert" className="w-8 h-8 text-slate-400" strokeWidth={1.5} />
        </div>
        <h2 className="h3">{t('leadDetail.notFound')}</h2>
        <Link href={'/leads'} className="mt-4">
          <Button variant="secondary">{t('leadDetail.back')}</Button>
        </Link>
      </div>
    );
  }

  const fullName = `${lead.person.firstName} ${lead.person.lastName}`;
  const isClosed = lead.status === 'Convertido' || lead.status === 'Perdido';
  // `canEdit` ya excluye al interesado eliminado (se ve con el aviso de eliminación, sin acciones).
  const canAct = canEdit;
  const phone = lead.person.phone;

  return (
    <div className="space-y-6 max-w-3xl">
      {/* ── Flashes ── */}
      {successMsg && (
        <div className="p-3 rounded-lg bg-green-50 border border-green-200 text-green-700 text-sm">
          {successMsg}
        </div>
      )}
      {failure && (
        <div className="flex items-start gap-2">
          <ErrorNotice error={failure.error} fallback={failure.fallback} className="flex-1" />
          <button
            onClick={() => setFailure(null)}
            aria-label={tCommon('close')}
            className="mt-2 inline-flex text-slate-500 hover:text-slate-700"
          >
            <Icon name="close" className="h-4 w-4" strokeWidth={2} />
          </button>
        </div>
      )}

      {/* ── Header ── */}
      <div className="flex items-center gap-4">
        <Link
          href={'/leads'}
          className="p-2 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
          aria-label={t('leadDetail.back')}
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M10.5 19.5 3 12m0 0 7.5-7.5M3 12h18" />
          </svg>
        </Link>
        <div>
          <p className="eyebrow">{t('leadDetail.title')}</p>
          <h1 className="h2">{fullName}</h1>
          <div className="flex items-center gap-2 mt-1">
            {/* La etapa del embudo manda; el estado solo se muestra cuando el lead ya se cerró. */}
            {lead.status === 'Convertido' || lead.status === 'Perdido' ? (
              <StatusBadge domain="lead" status={lead.status} dot={false} />
            ) : (
              <Badge variant="info">{lead.currentStage.name}</Badge>
            )}
            <span className="text-sm text-[var(--color-muted)]">{lead.pipeline.name}</span>
          </div>
        </div>
      </div>

      <DeletedNotice
        deletedAt={lead.deletedAt}
        deletedBy={lead.deletedBy}
        action={
          lead.person.deletedAt ? (
            // Con la persona eliminada no se restaura (409): primero va la persona, que trae a sus interesados.
            <p className="max-w-xs text-sm text-[var(--color-muted)]">
              {tRestore('leadPersonDeleted', { name: `${lead.person.firstName} ${lead.person.lastName}` })}{' '}
              <Link href={`/persons/${lead.person.id}`} className="text-brand-600 underline-offset-2 hover:underline">
                {tRestore('openPerson')}
              </Link>
            </p>
          ) : (
            <RestoreButton
              kind="lead"
              id={lead.id}
              name={`${lead.person.firstName} ${lead.person.lastName}`}
              variant="primary"
              onRestored={(result) => {
                setRestored(result);
                void loadData();
              }}
            />
          )
        }
      />
      <RestoreSummary kind="lead" result={restored} onDismiss={() => setRestored(null)} />

      {/* ── Info card ── */}
      <div className="card-lux p-6 space-y-5">
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
          <DetailRow label={t('leadDetail.source')} value={tLeads(`sources.${lead.source}`)} />
          {lead.property && (
            <DetailRow
              label={t('leadDetail.property')}
              value={lead.property.deletedAt ? `${lead.property.title} ${tCommon('deletedSuffix')}` : lead.property.title}
            />
          )}
          {lead.budget != null && (
            <DetailRow
              label={t('leadDetail.budget')}
              value={formatMoney(Number(lead.budget), lead.budgetCurrency)}
            />
          )}
          {lead.property && (
            <DetailRow
              label={t('leadDetail.property')}
              value={
                <Link href={`/properties/${lead.property.id}`} className="text-[var(--color-brand-600)] hover:underline">
                  {lead.property.title}
                </Link>
              }
            />
          )}
          <DetailRow label={t('leadDetail.pipeline')} value={lead.pipeline.name} />
          <DetailRow label={t('leadDetail.stage')} value={lead.currentStage.name} />
          {lead.assignedToUser && (
            <DetailRow
              label={t('leadDetail.assignedTo')}
              value={`${lead.assignedToUser.firstName} ${lead.assignedToUser.lastName}`}
            />
          )}
          {lead.lastContactAt && (
            <DetailRow label={t('leadDetail.lastContact')} value={formatRelativeTime(lead.lastContactAt)} />
          )}
          {lead.person.email && <DetailRow label={tLeads('form.email')} value={lead.person.email} />}
          {phone && <DetailRow label={tLeads('form.phone')} value={phone} />}
        </div>
        <SubmittedDataBadge submittedName={lead.submittedName} submittedPhone={lead.submittedPhone} />
        {lead.notes && (
          <div>
            <p className="micro text-[var(--color-muted)]">{tLeads('form.notes')}</p>
            <p className="mt-0.5 whitespace-pre-wrap text-sm text-[var(--color-text)]">{lead.notes}</p>
          </div>
        )}
        {lead.status === 'Perdido' && lead.lostReason && (
          <div>
            <p className="micro text-[var(--color-muted)]">{tLeads('actions.lostReason')}</p>
            <p className="mt-0.5 whitespace-pre-wrap text-sm text-[var(--color-text)]">{lead.lostReason}</p>
          </div>
        )}
      </div>

      {/* ── Action bar ── */}
      {canAct && (
        <div className="flex flex-wrap gap-3">
          <Button variant="primary" size="sm" onClick={() => setShowInteractionModal(true)}>
            <Icon name="plus" className="h-4 w-4" strokeWidth={2} />
            {t('logInteraction')}
          </Button>
          <Button variant="secondary" size="sm" onClick={() => setShowVisitModal(true)}>
            <Icon name="calendar" className="h-4 w-4" strokeWidth={1.75} />
            {t('scheduleVisit')}
          </Button>
          {phone && (
            <Button variant="secondary" size="sm" onClick={() => window.open(buildWhatsAppLink(phone, whatsappGreeting(fullName)), '_blank')}>
              <Icon name="phone" className="h-4 w-4" strokeWidth={1.75} />
              {t('whatsapp')}
            </Button>
          )}
          {lead.person.email && (
            <Button variant="secondary" size="sm" onClick={() => void openSendEmailModal()}>
              <Icon name="mail" className="h-4 w-4" strokeWidth={1.75} />
              {t('sendEmail')}
            </Button>
          )}
          <Button variant="secondary" size="sm" onClick={() => setShowEdit(true)}>
            <Icon name="edit" className="h-4 w-4" strokeWidth={1.75} />
            {tLeads('edit.button')}
          </Button>
          {!isClosed && (
            <>
              <Button variant="secondary" size="sm" onClick={() => void openReassign()}>
                <Icon name="refresh" className="h-4 w-4" strokeWidth={1.75} />
                {tLeads('actions.reassign')}
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setShowConvert(true)}>
                <Icon name="check" className="h-4 w-4" strokeWidth={1.75} />
                {tLeads('actions.convert')}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setShowLose(true)}>
                <Icon name="close" className="h-4 w-4" strokeWidth={1.75} />
                {tLeads('actions.markLost')}
              </Button>
            </>
          )}
        </div>
      )}

      {/* ── Timeline ── */}
      <div className="card-lux p-6 space-y-4">
        <div>
          <p className="eyebrow">{t('leadDetail.title')}</p>
          <h2 className="h3">{t('timeline')}</h2>
        </div>
        <ListTransition
          state={timelineState}
          skeleton={null}
          empty={<EmptyState iconName="calendarClock" title={t('empty')} />}
        >
          <AnimatedList className="space-y-3">
            {timeline.map((entry, i) => {
              if (entry.kind === 'interaction') {
                const interaction = entry.item;
                return (
                  <StaggerItem key={`int-${interaction.id}`} index={i}>
                    <div className="flex items-start gap-3 p-3 rounded-[var(--radius-lg)] bg-[var(--color-bg)] border border-[var(--color-border)]">
                      <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--color-surface)] text-[var(--color-muted)]">
                        <Icon name={INTERACTION_ICON[interaction.type] || 'edit'} className="h-4 w-4" strokeWidth={1.75} />
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <Badge variant="neutral">{t(`types.${interaction.type}`)}</Badge>
                          <span className="text-xs text-[var(--color-muted)]">{formatRelativeTime(interaction.occurredAt)}</span>
                        </div>
                        {interaction.notes && (
                          <p className="text-sm text-[var(--color-text)] mt-1 whitespace-pre-wrap">{interaction.notes}</p>
                        )}
                        {interaction.user && (
                          <p className="text-xs text-[var(--color-muted)] mt-1">
                            {t('contactedBy')}: {interaction.user.firstName} {interaction.user.lastName}
                          </p>
                        )}
                      </div>
                    </div>
                  </StaggerItem>
                );
              }

              const visit = entry.item;
              const addr = visitAddress(visit);
              return (
                <StaggerItem key={`visit-${visit.id}`} index={i}>
                  <div className="flex items-start gap-3 p-3 rounded-[var(--radius-lg)] bg-[var(--color-bg)] border border-[var(--color-border)]">
                    <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--color-surface)] text-[var(--color-muted)]">
                      <Icon name="calendar" className="h-4 w-4" strokeWidth={1.75} />
                    </span>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Badge variant="brand">{t('visits.title')}</Badge>
                        <StatusBadge domain="visita" status={visit.status} dot={false} />
                        <span className="text-xs text-[var(--color-muted)]">{formatDateTime(visit.scheduledAt, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                      </div>
                      {addr && (
                        <p className="text-xs text-[var(--color-muted)] mt-1 flex items-center gap-1">
                          <Icon name="mapPin" className="h-3.5 w-3.5" strokeWidth={1.75} />
                          {addr}
                        </p>
                      )}
                      {visit.outcome && (
                        <p className="text-xs font-medium text-[var(--color-text)] mt-1">
                          {t('visits.outcome')}: {t(`visits.outcomes.${visit.outcome}`)}
                        </p>
                      )}
                      {visit.notes && (
                        <p className="text-sm text-[var(--color-text)] mt-1 whitespace-pre-wrap">{visit.notes}</p>
                      )}
                      {visit.user && (
                        <p className="text-xs text-[var(--color-muted)] mt-1">
                          {t('contactedBy')}: {visit.user.firstName} {visit.user.lastName}
                        </p>
                      )}
                    </div>
                  </div>
                </StaggerItem>
              );
            })}
          </AnimatedList>
        </ListTransition>
        {(interactions.length < interactionsTotal || visits.length < visitsTotal) && (
          <div className="flex flex-wrap gap-2">
            {interactions.length < interactionsTotal && (
              <Button variant="secondary" size="sm" disabled={loadingMore !== null} onClick={() => void loadMore('interactions')}>
                {t('loadMoreInteractions', { shown: interactions.length, total: interactionsTotal })}
              </Button>
            )}
          </div>
        )}
      </div>

      {/* ── Visitas ── */}
      <div className="card-lux p-6 space-y-4">
        <div>
          <p className="eyebrow">{t('leadDetail.title')}</p>
          <h2 className="h3">{t('visits.title')}</h2>
        </div>
        <RowList
          items={visits}
          loading={false}
          keyOf={(v) => v.id}
          renderItem={(v) => {
            const addr = visitAddress(v);
            return (
              <EntityRow
                accent="none"
                leading={
                  <span
                    className="flex h-10 w-10 items-center justify-center rounded-full"
                    style={{
                      backgroundColor: 'color-mix(in oklab, var(--color-brand-500) 14%, var(--color-surface))',
                      color: 'var(--color-brand-600)',
                    }}
                  >
                    <Icon name="calendar" className="h-5 w-5" strokeWidth={1.75} />
                  </span>
                }
                title={
                  <span className="inline-flex flex-wrap items-center gap-2">
                    <span>{formatDateTime(v.scheduledAt, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                    <StatusBadge domain="visita" status={v.status} dot={false} />
                    {v.outcome && <Badge variant="brand">{t(`visits.outcomes.${v.outcome}`)}</Badge>}
                  </span>
                }
                subtitle={v.notes || undefined}
                meta={addr && <EntityRow.Meta items={[{ icon: 'mapPin', label: addr }]} />}
                actions={
                  canAct && (
                    <EntityRow.Action onClick={() => openUpdateVisit(v)} variant="ghost">
                      {t('visits.updateVisit')}
                    </EntityRow.Action>
                  )
                }
              />
            );
          }}
          empty={<EmptyState iconName="calendarClock" title={t('emptyVisits')} />}
        />
        {visits.length < visitsTotal && (
          <Button variant="secondary" size="sm" disabled={loadingMore !== null} onClick={() => void loadMore('visits')}>
            {t('loadMoreVisits', { shown: visits.length, total: visitsTotal })}
          </Button>
        )}
      </div>

      {/* ──────── Log Interaction Modal ──────── */}
      <Dialog open={showInteractionModal} onClose={() => setShowInteractionModal(false)} busy={submitting} className="sm:max-w-md">
        <DialogHeader>
          <h3 className="text-lg font-semibold text-slate-900">{t('logInteraction')}</h3>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">{t('type')}</label>
            <select
              value={interactionType}
              onChange={(e) => setInteractionType(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500"
            >
              {Object.values(InteractionType).map((type) => (
                <option key={type} value={type}>
                  {t(`types.${type}`)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">{t('notes')}</label>
            <textarea
              value={interactionNotes}
              onChange={(e) => setInteractionNotes(e.target.value)}
              rows={4}
              className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500 resize-none"
              placeholder={t('notesPlaceholder')}
            />
          </div>
        </DialogBody>
        <DialogFooter>
          <button
            onClick={() => setShowInteractionModal(false)}
            className="px-4 py-2.5 rounded-lg border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors"
          >
            {tCommon('cancel')}
          </button>
          <button
            onClick={handleCreateInteraction}
            disabled={submitting}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-brand-500 text-white text-sm font-medium hover:bg-brand-600 transition-colors disabled:opacity-50"
          >
            {submitting && <Spinner className="w-4 h-4 text-white" />}
            {submitting ? tCommon('saving') : tCommon('save')}
          </button>
        </DialogFooter>
      </Dialog>

      {/* ──────── Schedule Visit Modal ──────── */}
      <Dialog open={showVisitModal} onClose={() => setShowVisitModal(false)} busy={submitting} className="sm:max-w-md">
        <DialogHeader>
          <h3 className="text-lg font-semibold text-slate-900">{t('scheduleVisit')}</h3>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">{t('visits.scheduledAt')}</label>
            <input
              type="datetime-local"
              value={visitScheduledAt}
              onChange={(e) => setVisitScheduledAt(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">{t('notes')}</label>
            <textarea
              value={visitNotes}
              onChange={(e) => setVisitNotes(e.target.value)}
              rows={3}
              className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500 resize-none"
              placeholder={t('visits.notesPlaceholder')}
            />
          </div>
        </DialogBody>
        <DialogFooter>
          <button
            onClick={() => setShowVisitModal(false)}
            className="px-4 py-2.5 rounded-lg border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors"
          >
            {tCommon('cancel')}
          </button>
          <button
            onClick={handleCreateVisit}
            disabled={submitting || !visitScheduledAt}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-brand-500 text-white text-sm font-medium hover:bg-brand-600 transition-colors disabled:opacity-50"
          >
            {submitting && <Spinner className="w-4 h-4 text-white" />}
            {submitting ? tCommon('saving') : tCommon('save')}
          </button>
        </DialogFooter>
      </Dialog>

      {/* ──────── Update Visit Modal ──────── */}
      <Dialog open={showUpdateVisitModal && !!selectedVisit} onClose={() => setShowUpdateVisitModal(false)} busy={submitting} className="sm:max-w-md">
        <DialogHeader>
          <h3 className="text-lg font-semibold text-slate-900">{t('visits.updateVisit')}</h3>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">{t('visits.status')}</label>
            <select
              value={visitStatus}
              onChange={(e) => setVisitStatus(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500"
            >
              {Object.values(VisitStatus).map((s) => (
                <option key={s} value={s}>
                  {t(`visits.statuses.${s}`)}
                </option>
              ))}
            </select>
          </div>

          {visitStatus === VisitStatus.Completada && (
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">{t('visits.outcome')}</label>
              <select
                value={visitOutcome}
                onChange={(e) => setVisitOutcome(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500"
              >
                <option value="">{t('visits.outcomePlaceholder')}</option>
                {Object.values(VisitOutcome).map((o) => (
                  <option key={o} value={o}>
                    {t(`visits.outcomes.${o}`)}
                  </option>
                ))}
              </select>
            </div>
          )}
        </DialogBody>
        <DialogFooter>
          <button
            onClick={() => setShowUpdateVisitModal(false)}
            className="px-4 py-2.5 rounded-lg border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors"
          >
            {tCommon('cancel')}
          </button>
          <button
            onClick={handleUpdateVisit}
            disabled={submitting}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-brand-500 text-white text-sm font-medium hover:bg-brand-600 transition-colors disabled:opacity-50"
          >
            {submitting && <Spinner className="w-4 h-4 text-white" />}
            {submitting ? tCommon('saving') : tCommon('save')}
          </button>
        </DialogFooter>
      </Dialog>

      {/* ──────── Send Email Modal ──────── */}
      <Dialog open={showSendEmailModal} onClose={() => setShowSendEmailModal(false)} busy={sendingEmail}>
        <DialogHeader>
          <h3 className="text-lg font-semibold text-slate-900">{t('sendEmail')}</h3>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {sendError != null && <ErrorNotice error={sendError} fallback={t('sendEmailError')} />}
          {templatesError != null && (
            <ErrorNotice error={templatesError} fallback={t('templatesLoadError')} onRetry={() => void loadEmailTemplates()} />
          )}
          {!templatesLoading && templatesError == null && emailTemplates.length === 0 && (
            <p className="rounded-lg border border-dashed border-slate-300 px-3 py-2 text-sm text-slate-600">
              {t('noTemplates')}{' '}
              {canManageTemplates && (
                <Link href="/configuracion/plantillas-de-correo" className="font-medium text-[var(--color-brand-600)] underline">
                  {t('manageTemplates')}
                </Link>
              )}
            </p>
          )}
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">{t('selectTemplate')}</label>
            <select
              value={selectedTemplateId}
              onChange={(e) => setSelectedTemplateId(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500"
            >
              <option value="">— {t('selectTemplate')} —</option>
              {emailTemplates.map((tmpl) => (
                <option key={tmpl.id} value={tmpl.id}>
                  {tmpl.name}
                </option>
              ))}
            </select>
          </div>

          {lead?.person.email && (
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">{tLeads('form.email')}</label>
              <p className="text-sm text-slate-600 bg-slate-50 rounded-lg px-3 py-2.5 border border-slate-200">
                {lead.person.email}
              </p>
            </div>
          )}

          {selectedTemplate && (
            <div className="bg-slate-50 rounded-lg border border-slate-200 p-4 space-y-3">
              <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">{t('previewEmail')}</p>
              <div>
                <p className="text-xs text-slate-500 mb-1">{t('emailSubject')}</p>
                <p className="text-sm font-medium text-slate-900 bg-white rounded-md border border-slate-200 px-3 py-2">
                  {previewSubjectEmail}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 mb-1">{t('emailBody')}</p>
                {/* La plantilla es HTML escrito por una persona: se muestra en un marco aislado, sin scripts. */}
                <iframe
                  title={t('emailBody')}
                  sandbox=""
                  srcDoc={previewBodyEmail}
                  className="h-48 w-full rounded-md border border-slate-200 bg-white"
                />
              </div>

              {selectedTemplate.variables.length > 0 && (
                <div>
                  <p className="text-xs text-slate-500 mb-1">{t('variablesPreview')}:</p>
                  <div className="flex flex-wrap gap-1.5">
                    {selectedTemplate.variables.map((v) => (
                      <span
                        key={v}
                        className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                          variableMap[v]
                            ? 'bg-green-50 text-green-700 border border-green-200'
                            : 'bg-amber-50 text-amber-700 border border-amber-200'
                        }`}
                      >
                        {v}: {variableMap[v] || (RESOLVED_ON_SEND.includes(v) ? t('resolvedOnSend') : `{{${v}}}`)}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </DialogBody>
        <DialogFooter>
          <button
            onClick={() => setShowSendEmailModal(false)}
            className="px-4 py-2.5 rounded-lg border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors"
          >
            {tCommon('cancel')}
          </button>
          <button
            onClick={handleSendEmail}
            disabled={sendingEmail || !selectedTemplateId || templatesLoading}
            className="px-4 py-2.5 rounded-lg bg-brand-500 text-white text-sm font-medium hover:bg-brand-600 transition-colors disabled:opacity-50"
          >
            {sendingEmail ? t('sending') : t('sendEmail')}
          </button>
        </DialogFooter>
      </Dialog>

      {/* ──────── Edición, reasignación y cierre ──────── */}
      <EditLeadModal open={showEdit} lead={lead} onClose={() => setShowEdit(false)} onDone={() => void loadData()} />
      <ReassignModal open={showReassign} lead={lead} users={assignable} onClose={() => setShowReassign(false)} onDone={() => void loadData()} />
      <ConvertModal open={showConvert} lead={lead} onClose={() => setShowConvert(false)} onDone={() => void loadData()} />
      <LoseModal open={showLose} lead={lead} onClose={() => setShowLose(false)} onDone={() => void loadData()} />
    </div>
  );
}
