'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { useAuth } from '@/lib/auth-context';
import { apiClient, ApiRequestError } from '@/lib/api-client';
import { Spinner } from '@/components/ui/spinner';
import { Button } from '@/components/ui/button';
import {
  LiquidacionStatus,
  LineItemType,
  getManualLiquidacionTransitions,
  isModuleLine,
} from '@realfy/shared';
import { useState, useEffect, useCallback, useMemo } from 'react';
import { Link } from '@/i18n/navigation';
import { StatusBadge } from '@/components/ui/status-badge';
import { PaymentForm } from './payment-form';
import { CompensationDialog, type LessorOption } from './compensation-dialog';
import { PayoffPanel } from './payoff-panel';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogBody, DialogFooter, DialogHeader } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/cn';
import { Icon } from '@/components/ui/icon';
import { formatMoneyFixed, formatDate, formatLocalDate, toUtcDay } from '@/lib/format';
import { useCan } from '@/lib/permissions';
import { downloadFile } from '@/lib/download';
import { toast } from '@/lib/toast';
import { printReceipt } from '@/components/cash/print-receipt';
import { DeletedMark } from '@/components/ui/deleted-mark';
import { isPositiveAmount, subtractAmounts, sumAmounts } from '@/lib/money';
import { today } from '@/lib/today';
import { amountIssue, editableAmount, MONEY, readAmount, type NumberLocale } from '@/lib/amount-input';
import { AmountInput } from '@/components/ui/amount-input';
import { VoidPaymentDialog } from './void-payment-dialog';
import { ActivePaymentsNotice, type BlockingPayment } from './active-payments-notice';
import { RentCheckPanel, provenanceById, type RentCheck } from './rent-check-panel';

/* ──────────── Types ──────────── */

interface LineItem {
  id: string;
  type: string;
  description: string;
  amount: string | number;
  meta?: { daysOverdue?: number } | null;
  beneficiary?: string;
  commissionable?: boolean;
  /** Origen del renglón: los que trae otro módulo no se editan, solo se quitan. */
  sourceType?: string | null;
}

interface Payment {
  id: string;
  amount: string | number;
  method: string;
  reference?: string;
  notes?: string;
  paidAt: string;
  receivedBy?: string | null;
  inCustody?: boolean;
  account?: { id: string; name: string; kind: string; currency: string } | null;
  /** `label` es el número del recibo como se imprime (lo arma la API). */
  receipt?: { id: string; series: string; number: number; label: string } | null;
  compensations?: { id: string; fromLessorId: string; toLessorId: string; amount: string | number; voidedAt?: string | null }[];
  createdAt?: string;
  /** Anulado: queda a la vista, tachado, y no cuenta para el saldo. */
  voidedAt?: string | null;
  voidReason?: string | null;
}

interface LiquidacionData {
  id: string;
  status: string;
  period?: string;
  month?: number;
  year?: number;
  dueDate?: string;
  sentAt?: string | null;
  paidAt?: string | null;
  total?: string | number;
  subtotal?: string | number;
  totalAmount?: string | number;
  currency?: string;
  createdAt: string;
  updatedAt: string;
  kind?: string;
  isProvisional?: boolean;
  receiptNumber?: string | null;
  /** Lo cobrado con cobros vigentes y el saldo, calculados por la API (texto con 2 decimales). */
  paidAmount?: string;
  balance?: string;
  /** Advertencias de una liquidación editable; `ADJUSTMENT_PENDING` bloquea la aprobación. */
  warnings?: { code: string; adjustmentDate?: string }[];
  /** Lo que los descuentos superan al subtotal: el total queda en cero y el excedente se pierde. */
  discountExcess?: string | null;
  /** Cerrada sin cobro: Pagada sin pago, porque no había nada que cobrar. */
  closedWithoutPaymentAt?: string | null;
  /** El alquiler y las bonificaciones frente a lo que corresponde por contrato; null si la liquidación ya no se compara. */
  rentCheck?: RentCheck | null;
  contract?: {
    id: string;
    property?: { id: string; title: string; street?: string; number?: string | null; city?: string; deletedAt?: string | null };
    persons?: { role: string; person?: { id?: string; firstName?: string; lastName?: string; deletedAt?: string | null } | null }[];
    lessors?: { personId: string; person?: { firstName: string; lastName: string } | null }[];
  };
  lineItems: LineItem[];
  payments: Payment[];
}

interface LiquidacionDetailProps {
  liquidacionId: string;
}

/* ──────────── Helpers ──────────── */



const MINUS = '\u2212';
const LABEL = 'text-[11px] uppercase tracking-wider text-[var(--color-muted)]';
const BACK_LINK = 'inline-flex items-center gap-1.5 text-sm font-medium text-[var(--color-brand-600)] hover:underline';
const ICON_BUTTON =
  'inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--color-muted)] transition-colors hover:bg-[var(--color-surface-sunken)] hover:text-[var(--color-text)]';
const FIELD =
  'mt-1 block h-10 w-full rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 text-sm text-[var(--color-text)] focus:border-[var(--color-brand-500)] focus:outline-none focus:ring-2 focus:ring-[color-mix(in_oklab,var(--color-brand-500)_30%,transparent)]';

function toneStyle(tone: 'success' | 'danger' | 'warning') {
  return {
    borderColor: `color-mix(in oklab, var(--color-${tone}) 28%, var(--color-border))`,
    backgroundColor: `color-mix(in oklab, var(--color-${tone}) 9%, var(--color-surface))`,
    color: `color-mix(in oklab, var(--color-${tone}) 72%, var(--color-text))`,
  };
}

function transitionVariant(target: string): 'primary' | 'secondary' | 'ghost' {
  if (target === LiquidacionStatus.Anulada) return 'ghost';
  if (target === LiquidacionStatus.Borrador) return 'secondary';
  return 'primary';
}

/** Imprime el recibo de cobro numerado de un pago. */
function PaymentReceiptButton({ receipt }: { receipt: NonNullable<Payment['receipt']> }) {
  const tPayments = useTranslations('liquidaciones.payments');
  const tCommon = useTranslations('common');
  const { label } = receipt;
  return (
    <Button
      variant="secondary"
      size="sm"
      onClick={() => void printReceipt(receipt.id, label, tCommon('downloadFailed'))}
    >
      {tPayments('printReceiptNumber', { number: label })}
    </Button>
  );
}

/** Los cobros vigentes que impiden anular, del 409 `LIQUIDACION_HAS_ACTIVE_PAYMENTS`. */
function blockingPaymentsOf(err: unknown): BlockingPayment[] | null {
  if (!(err instanceof ApiRequestError) || err.errorCode !== 'LIQUIDACION_HAS_ACTIVE_PAYMENTS') return null;
  const list = (err.details as { payments?: { id: string; amount: string; paidAt: string; receipt?: { label?: string } | null }[] } | undefined)?.payments ?? [];
  return list.map((p) => ({ id: p.id, amount: p.amount, paidAt: p.paidAt, receipt: p.receipt?.label ?? null }));
}

/* ──────────── Main Component ──────────── */

export function LiquidacionDetail({ liquidacionId }: LiquidacionDetailProps) {
  const t = useTranslations('liquidaciones');
  const tDetail = useTranslations('liquidaciones.detail');
  const tDoc = useTranslations('liquidaciones.document');
  const tLineItems = useTranslations('liquidaciones.lineItems');
  const tAll = useTranslations();
  const locale = useLocale() as NumberLocale;
  const tRent = useTranslations('liquidaciones.rentCheck');
  const tTotals = useTranslations('liquidaciones.totals');
  const tTransitions = useTranslations('liquidaciones.transitions');
  const tPayments = useTranslations('liquidaciones.payments');
  const tMethods = useTranslations('liquidaciones.paymentMethods');
  const tTypes = useTranslations('liquidaciones.lineItemTypes');
  const tBeneficiary = useTranslations('liquidaciones.beneficiary');
  const tKinds = useTranslations('liquidaciones.kinds');
  const tCash = useTranslations('cash');
  const tMonths = useTranslations('liquidaciones.months');
  const tErrors = useTranslations('liquidaciones.errors');
  const tCommon = useTranslations('common');
  const confirm = useConfirm();
  const { user } = useAuth();

  const [data, setData] = useState<LiquidacionData | null>(null);
  const [loading, setLoading] = useState(true);
  // Un 404 es "no existe"; cualquier otro fallo (red, 500) ofrece reintentar y no vacía lo que se ve.
  const [loadError, setLoadError] = useState<'notFound' | 'failed' | null>(null);
  const [voiding, setVoiding] = useState<Payment | null>(null);
  const [blocking, setBlocking] = useState<BlockingPayment[] | null>(null);
  const [actionLoading, setActionLoading] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);
  const [showPaymentForm, setShowPaymentForm] = useState(false);
  const [payoff, setPayoff] = useState<{ amount: string; date: string } | null>(null);
  const [showLineItemForm, setShowLineItemForm] = useState(false);
  const [editingLineItem, setEditingLineItem] = useState<LineItem | null>(null);

  // Line item form state
  const [liType, setLiType] = useState('');
  const [liDescription, setLiDescription] = useState('');
  const [liAmount, setLiAmount] = useState('');
  const [lineItemError, setLineItemError] = useState('');
  // El aviso del envío ya marca el campo: el propio no se repite.
  const [liInvalid, setLiInvalid] = useState(false);

  const canAct = useCan('liquidaciones.act');
  const canConfirmRent = useCan('liquidaciones.confirmRent');
  const canCompensate = useCan('cash.manage');
  const tComp = useTranslations('liquidaciones.compensations');
  const [compensating, setCompensating] = useState<string | null>(null);
  const readOnly = !!user && !canAct;

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiClient<LiquidacionData>(`/liquidaciones/${liquidacionId}`);
      setData(res);
      setLoadError(null);
    } catch (err) {
      if (err instanceof ApiRequestError && err.statusCode === 404) {
        setData(null);
        setLoadError('notFound');
      } else {
        setLoadError('failed');
      }
    } finally {
      setLoading(false);
    }
  }, [liquidacionId]);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  // Locadores del contrato (sin repetir), para compensar un cobro y nombrar las compensaciones.
  const lessorOptions = useMemo<LessorOption[]>(() => {
    const unique = new Map<string, string>();
    for (const l of data?.contract?.lessors ?? []) {
      if (!unique.has(l.personId)) unique.set(l.personId, l.person ? `${l.person.firstName} ${l.person.lastName}` : l.personId);
    }
    return [...unique].map(([personId, name]) => ({ personId, name }));
  }, [data]);
  const lessorName = (id: string) => lessorOptions.find((l) => l.personId === id)?.name ?? tComp('otherLessor');

  // Computed: importes exactos (decimal), nunca en coma flotante. El saldo lo calcula la API.
  const totalAmount = data ? subtractAmounts(data.totalAmount || data.total || data.subtotal || 0, 0) : '0.00';
  const activePayments = (data?.payments ?? []).filter((p) => !p.voidedAt);
  // Solo el último cobro vigente se anula: el reparto de cada cobro sale de los anteriores. El
  // último es el de creación más reciente y, a igualdad, el de id mayor (el mismo orden que la API).
  const lastActiveId = [...activePayments]
    .sort((a, b) => (a.createdAt ?? a.paidAt).localeCompare(b.createdAt ?? b.paidAt) || a.id.localeCompare(b.id))
    .at(-1)?.id;
  const remainingBalance = data
    ? (data.balance ?? subtractAmounts(totalAmount, sumAmounts(activePayments.map((p) => p.amount))))
    : '0.00';
  const hasBalance = isPositiveAmount(remainingBalance);
  const isEditable = data && [LiquidacionStatus.Borrador, LiquidacionStatus.Revision].includes(data.status as LiquidacionStatus);
  // Pagada no se ofrece: la fija el registro de los cobros cuando cubren el total.
  const validTransitions = data ? getManualLiquidacionTransitions(data.status as LiquidacionStatus) : [];

  const subtotal = sumAmounts((data?.lineItems ?? []).filter((li) => li.type !== LineItemType.Descuento).map((li) => li.amount));
  const discounts = sumAmounts((data?.lineItems ?? []).filter((li) => li.type === LineItemType.Descuento).map((li) => li.amount));

  /* ──── Actions ──── */

  async function handleTransition(targetStatus: LiquidacionStatus) {
    if (targetStatus === LiquidacionStatus.Anulada) {
      // Con cobros vigentes no se anula: la pantalla dice cuáles y cómo seguir sin pedir confirmación.
      if (activePayments.length > 0) {
        setFeedback(null);
        setBlocking(activePayments.map((p) => ({ id: p.id, amount: String(p.amount), paidAt: p.paidAt, receipt: p.receipt?.label ?? null })));
        return;
      }
      if (!(await confirm({ body: tTransitions('confirmAnulada'), tone: 'danger' }))) return;
    }
    if (targetStatus === LiquidacionStatus.Enviada) {
      // Enviar le escribe al inquilino y no se deshace: se confirma.
      if (!(await confirm({ body: tTransitions('confirmEnviada') }))) return;
    }
    if (targetStatus === LiquidacionStatus.Aprobada && data?.discountExcess) {
      // Los descuentos superan el subtotal: el excedente no se traslada a otro período.
      const body = tTransitions('confirmApproveDiscountExcess', { amount: formatMoneyFixed(data.discountExcess, data.currency) });
      if (!(await confirm({ body, tone: 'danger' }))) return;
    }
    setActionLoading(targetStatus);
    setFeedback(null);
    setBlocking(null);
    try {
      await apiClient(`/liquidaciones/${liquidacionId}/transition`, {
        method: 'POST',
        body: JSON.stringify({ status: targetStatus }),
      });
      setFeedback({ type: 'success', msg: tTransitions('success') });
      void fetchData();
    } catch (err) {
      const blockers = blockingPaymentsOf(err);
      if (blockers) {
        setBlocking(blockers);
        void fetchData();
      } else {
        setFeedback({ type: 'error', msg: err instanceof ApiRequestError ? err.message : tTransitions('error') });
      }
    } finally {
      setActionLoading('');
    }
  }

  async function handleCloseWithoutPayment() {
    if (!(await confirm({ body: tTransitions('confirmCloseWithoutPayment') }))) return;
    setActionLoading('close');
    setFeedback(null);
    try {
      await apiClient(`/liquidaciones/${liquidacionId}/close-without-payment`, { method: 'POST' });
      setFeedback({ type: 'success', msg: tTransitions('success') });
      void fetchData();
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof ApiRequestError ? err.message : tTransitions('error') });
    } finally {
      setActionLoading('');
    }
  }

  function openAddLineItem() {
    setEditingLineItem(null);
    setLineItemError('');
    setLiInvalid(false);
    setLiType('');
    setLiDescription('');
    setLiAmount('');
    setShowLineItemForm(true);
  }

  function openEditLineItem(li: LineItem) {
    setEditingLineItem(li);
    setLineItemError('');
    setLiInvalid(false);
    setLiType(li.type);
    setLiDescription(li.description);
    setLiAmount(editableAmount(li.amount, locale));
    setShowLineItemForm(true);
  }

  async function handleSaveLineItem(e: React.FormEvent) {
    e.preventDefault();
    // El importe va como texto decimal canónico, leído como se escribe en el idioma y sin pasar por coma flotante.
    const lineItemSpec = { ...MONEY, currency: data?.currency };
    const amount = readAmount(liAmount, locale, lineItemSpec);
    if (amount === null) {
      const issue = amountIssue(liAmount, locale, lineItemSpec);
      setLineItemError(issue ? tAll(issue) : tLineItems('invalidAmount'));
      setLiInvalid(true);
      return;
    }
    setLineItemError('');
    setLiInvalid(false);
    setActionLoading('lineItem');
    setFeedback(null);
    try {
      if (editingLineItem) {
        await apiClient(`/liquidaciones/${liquidacionId}/line-items/${editingLineItem.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ type: liType, description: liDescription, amount }),
        });
        setFeedback({ type: 'success', msg: tLineItems('updateSuccess') });
      } else {
        await apiClient(`/liquidaciones/${liquidacionId}/line-items`, {
          method: 'POST',
          body: JSON.stringify({ type: liType, description: liDescription, amount }),
        });
        setFeedback({ type: 'success', msg: tLineItems('addSuccess') });
      }
      setShowLineItemForm(false);
      void fetchData();
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof ApiRequestError ? err.message : tLineItems('addError') });
    } finally {
      setActionLoading('');
    }
  }

  async function handleRemoveLineItem(lineItemId: string) {
    if (!(await confirm({ body: tLineItems('removeConfirm'), tone: 'danger' }))) return;
    setActionLoading('removeLineItem');
    setFeedback(null);
    try {
      await apiClient(`/liquidaciones/${liquidacionId}/line-items/${lineItemId}`, { method: 'DELETE' });
      setFeedback({ type: 'success', msg: tLineItems('removeSuccess') });
      void fetchData();
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof ApiRequestError ? err.message : tLineItems('removeError') });
    } finally {
      setActionLoading('');
    }
  }

  /* ──── Render ──── */

  if (loading && !data) {
    return (
      <div role="status" aria-busy="true" className="mx-auto max-w-3xl space-y-4">
        <span className="sr-only">{tCommon('loading')}</span>
        <Skeleton className="h-4 w-44" />
        <Skeleton className="h-[32rem] w-full rounded-[var(--radius-xl)]" />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
        <h2 className="text-lg font-semibold text-[var(--color-text)]">
          {loadError === 'notFound' ? tErrors('notFound') : tErrors('loadFailed')}
        </h2>
        {loadError !== 'notFound' && (
          <Button variant="secondary" size="sm" onClick={() => void fetchData()}>
            {tErrors('retry')}
          </Button>
        )}
        <Link href={'/liquidaciones'} className={BACK_LINK}>
          <Icon name="arrowLeft" className="h-4 w-4" />
          {tDoc('back')}
        </Link>
      </div>
    );
  }

  // Derive month/year from period ISO date if not provided directly
  const periodDate = data.period ? new Date(data.period) : null;
  const month = data.month ?? (periodDate ? periodDate.getUTCMonth() + 1 : undefined);
  const year = data.year ?? (periodDate ? periodDate.getUTCFullYear() : undefined);
  const periodLabel = month ? `${tMonths(String(month))} ${year}` : '—';
  const pendingAdjustment = data.warnings?.find((w) => w.code === 'ADJUSTMENT_PENDING');

  const property = data.contract?.property;
  const address = property ? [[property.street, property.number].filter(Boolean).join(' '), property.city].filter(Boolean).join(', ') : '';
  const tenants = (data.contract?.persons ?? [])
    .filter((p) => p.role === 'Inquilino' && p.person)
    .map((p) => ({
      id: p.person?.id,
      name: `${p.person?.firstName ?? ''} ${p.person?.lastName ?? ''}`.trim(),
      deletedAt: p.person?.deletedAt,
    }))
    .filter((p) => p.name);
  const money = (value: string | number) => formatMoneyFixed(value, data.currency);
  const lineItems = data.lineItems || [];
  const provenance = provenanceById(data.rentCheck);
  const payments = data.payments || [];
  const canEditLines = Boolean(isEditable && canAct);
  const canRegisterPayment =
    !readOnly && canAct && [LiquidacionStatus.Enviada, LiquidacionStatus.Vencida].includes(data.status as LiquidacionStatus);
  const isVoided = data.status === LiquidacionStatus.Anulada;
  const isOverdue = data.status === LiquidacionStatus.Vencida;
  // Una liquidación enviada o vencida de total cero se cierra a mano: no hay cobro que la salde.
  const canCloseWithoutPayment =
    canAct &&
    !isPositiveAmount(totalAmount) &&
    [LiquidacionStatus.Enviada, LiquidacionStatus.Vencida].includes(data.status as LiquidacionStatus);
  const dueDay = toUtcDay(data.dueDate);
  const daysLate =
    isOverdue && dueDay !== null
      ? Math.max(0, Math.round((Date.parse(`${today()}T00:00:00.000Z`) - dueDay) / 86_400_000))
      : null;

  const steps = [
    { key: 'created', label: tDoc('created'), at: data.createdAt },
    { key: 'sent', label: tDoc('sent'), at: data.sentAt },
    data.closedWithoutPaymentAt
      ? { key: 'paid', label: tDoc('closedWithoutPayment'), at: data.closedWithoutPaymentAt }
      : { key: 'paid', label: tDoc('paid'), at: data.status === LiquidacionStatus.Pagada ? data.paidAt : null },
  ];

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href={'/liquidaciones'} className={BACK_LINK}>
          <Icon name="arrowLeft" className="h-4 w-4" />
          {tDoc('back')}
        </Link>
        {!isVoided && (
          <Button
            variant="secondary"
            size="sm"
            onClick={() =>
              downloadFile(`/liquidaciones/${liquidacionId}/pdf`, `liquidacion-${liquidacionId}.pdf`).catch(() =>
                toast.error(tCommon('downloadFailed')),
              )
            }
          >
            <Icon name="download" className="h-4 w-4" strokeWidth={2} />
            {tDoc('download')}
          </Button>
        )}
      </div>

      {loadError === 'failed' && (
        <p role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-lg)] border px-4 py-3 text-sm" style={toneStyle('danger')}>
          {tErrors('loadFailed')}
          <Button variant="secondary" size="sm" onClick={() => void fetchData()}>
            {tErrors('retry')}
          </Button>
        </p>
      )}

      {blocking && (
        <ActivePaymentsNotice
          payments={blocking}
          currency={data.currency}
          onDismiss={() => setBlocking(null)}
        />
      )}

      {feedback && (
        <p
          role={feedback.type === 'error' ? 'alert' : 'status'}
          className="rounded-[var(--radius-lg)] border px-4 py-3 text-sm"
          style={toneStyle(feedback.type === 'success' ? 'success' : 'danger')}
        >
          {feedback.msg}
        </p>
      )}

      <article className="overflow-hidden rounded-[var(--radius-xl)] border border-[var(--color-border)] bg-[var(--color-surface)]">
        {/* Encabezado del comprobante */}
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--color-border)] px-5 py-5 sm:px-8">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[var(--color-muted)]">{tDoc('kicker')}</p>
            <h1 className={cn('mt-1 font-display text-2xl font-semibold tracking-tight text-[var(--color-text)]', isVoided && 'line-through')}>
              {periodLabel}
            </h1>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <StatusBadge domain="liquidacion" status={data.status} size="md" />
              {data.kind && data.kind !== 'Mensual' && <Badge variant="info">{tKinds(data.kind)}</Badge>}
              {data.isProvisional && (
                <Badge variant="warning" title={t('provisionalHint')}>{t('provisional')}</Badge>
              )}
              {pendingAdjustment && <Badge variant="warning">{t('adjustmentPending')}</Badge>}
              {data.rentCheck && !data.rentCheck.approvable && <Badge variant="warning">{tRent('badge')}</Badge>}
            </div>
          </div>
          <div className="sm:text-right">
            {data.receiptNumber && (
              <p className="font-mono text-xs tabular-nums text-[var(--color-muted)]">{tDoc('number', { number: data.receiptNumber })}</p>
            )}
            <p className="mt-2 text-[11px] uppercase tracking-wider text-[var(--color-muted)]">{tTotals('total')}</p>
            <p className="font-mono text-2xl font-semibold tabular-nums text-[var(--color-text)]">{money(totalAmount)}</p>
          </div>
        </header>

        {data.discountExcess && (
          <p role="alert" className="border-b px-5 py-3 text-sm sm:px-8" style={toneStyle('warning')}>
            {t('discountExcessHint', { amount: money(data.discountExcess) })}
          </p>
        )}
        {pendingAdjustment && (
          <p role="alert" className="border-b px-5 py-3 text-sm sm:px-8" style={toneStyle('warning')}>
            {t('adjustmentPendingHint', { date: formatLocalDate(pendingAdjustment.adjustmentDate, 'long') })}
          </p>
        )}

        {data.rentCheck && (
          <RentCheckPanel
            liquidacionId={liquidacionId}
            check={data.rentCheck}
            currency={data.currency}
            canRestore={canEditLines}
            canConfirm={canConfirmRent && !readOnly}
            approved={data.status === LiquidacionStatus.Aprobada}
            onChanged={() => void fetchData()}
            onFeedback={setFeedback}
          />
        )}

        {/* Partes y vencimiento */}
        <dl className="grid gap-4 border-b border-[var(--color-border)] px-5 py-4 sm:grid-cols-3 sm:px-8">
          <div className="min-w-0">
            <dt className={LABEL}>{tDetail('property')}</dt>
            <dd className="mt-0.5 text-sm font-medium text-[var(--color-text)]">{property ? (
              <>
                {property.title}
                <DeletedMark deletedAt={property.deletedAt} href={property.id ? `/properties/${property.id}` : undefined} />
              </>
            ) : (
              t('card.noProperty')
            )}</dd>
            {address && <dd className="text-xs text-[var(--color-muted)]">{address}</dd>}
            {data.contract && (
              <dd className="mt-1">
                <Link href={`/contracts/${data.contract.id}`} className="text-xs font-medium text-[var(--color-brand-600)] hover:underline">
                  {tDetail('viewContract')}
                </Link>
              </dd>
            )}
          </div>
          <div className="min-w-0">
            <dt className={LABEL}>{tDoc('tenant')}</dt>
            <dd className="mt-0.5 text-sm font-medium text-[var(--color-text)]">
              {tenants.length > 0
                ? tenants.map((p, i) => (
                    <span key={p.id ?? `${p.name}-${i}`}>
                      {i > 0 && ', '}
                      {p.name}
                      <DeletedMark deletedAt={p.deletedAt} href={p.id ? `/persons/${p.id}` : undefined} />
                    </span>
                  ))
                : '—'}
            </dd>
          </div>
          <div>
            <dt className={LABEL}>{tDetail('dueDate')}</dt>
            <dd className="mt-0.5 text-sm font-medium text-[var(--color-text)]">{formatDate(data.dueDate, 'long')}</dd>
            {daysLate !== null && (
              <dd className="text-xs font-medium" style={{ color: 'color-mix(in oklab, var(--color-danger) 80%, var(--color-text))' }}>
                {t('ledger.overdueDays', { days: daysLate })}
              </dd>
            )}
          </div>
        </dl>

        {/* Lo que sigue: cambios de estado */}
        {!readOnly && (validTransitions.length > 0 || canCloseWithoutPayment) && (
          <div className="flex flex-wrap items-center gap-2 border-b border-[var(--color-border)] bg-[var(--color-surface-sunken)] px-5 py-3 sm:px-8">
            {canCloseWithoutPayment && (
              <Button size="sm" onClick={() => void handleCloseWithoutPayment()} disabled={!!actionLoading}>
                {actionLoading === 'close' && <Spinner className="w-4 h-4" />}
                {tTransitions('closeWithoutPayment')}
              </Button>
            )}
            {validTransitions.map((target) => (
              <Button
                key={target}
                variant={transitionVariant(target)}
                size="sm"
                className={target === LiquidacionStatus.Anulada ? 'sm:ml-auto' : undefined}
                onClick={() => void handleTransition(target)}
                disabled={!!actionLoading}
              >
                {actionLoading === target && <Spinner className="w-4 h-4" />}
                {tTransitions(target)}
              </Button>
            ))}
          </div>
        )}

        {/* Conceptos */}
        <section className="border-b border-[var(--color-border)] px-5 py-4 sm:px-8">
          <div className="flex items-center justify-between gap-3">
            <h2 className={LABEL}>{tLineItems('title')}</h2>
            {canEditLines && (
              <Button variant="secondary" size="sm" onClick={openAddLineItem}>
                <Icon name="plus" className="h-4 w-4" strokeWidth={2} />
                {tLineItems('add')}
              </Button>
            )}
          </div>

          {lineItems.length === 0 ? (
            <p className="mt-2 text-sm text-[var(--color-muted)]">{tLineItems('empty')}</p>
          ) : (
            <ul className="mt-2 divide-y divide-[var(--color-border)]">
              {lineItems.map((li) => {
                const isDiscount = li.type === LineItemType.Descuento;
                const origin = isEditable ? provenance.get(li.id) : undefined;
                return (
                  <li key={li.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
                    <div className="min-w-0 flex-1 basis-48">
                      <p className="text-sm text-[var(--color-text)]">{li.description.replace(/\s*\[pid:[^\]]+\]/, '')}</p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-[var(--color-muted)]">
                        <span>{tTypes(li.type)}</span>
                        {li.beneficiary && <span>{tBeneficiary(li.beneficiary)}</span>}
                        {li.commissionable && <span>{t('commissionable')}</span>}
                        {origin && <Badge variant="info">{tRent(`provenance.${origin}`)}</Badge>}
                      </p>
                    </div>
                    <p
                      className={cn(
                        'ml-auto whitespace-nowrap font-mono text-sm tabular-nums',
                        isDiscount ? 'text-[var(--color-muted)]' : 'text-[var(--color-text)]',
                      )}
                    >
                      {isDiscount ? `${MINUS} ` : ''}
                      {money(li.amount)}
                    </p>
                    {canEditLines && (
                      <div className="flex items-center">
                        {!isModuleLine(li) && (
                          <button type="button" onClick={() => openEditLineItem(li)} aria-label={tLineItems('edit')} title={tLineItems('edit')} className={ICON_BUTTON}>
                            <Icon name="edit" className="h-4 w-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleRemoveLineItem(li.id)}
                          aria-label={tLineItems('remove')}
                          title={tLineItems('remove')}
                          className={cn(ICON_BUTTON, 'hover:text-[var(--color-danger)]')}
                        >
                          <Icon name="trash" className="h-4 w-4" />
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {lineItems.length > 0 && (
            <dl className="mt-3 space-y-1.5 sm:ml-auto sm:max-w-xs">
              <div className="flex items-baseline justify-between gap-4 text-sm text-[var(--color-muted)]">
                <dt>{tTotals('subtotal')}</dt>
                <dd className="font-mono tabular-nums">{money(subtotal)}</dd>
              </div>
              {isPositiveAmount(discounts) && (
                <div className="flex items-baseline justify-between gap-4 text-sm text-[var(--color-muted)]">
                  <dt>{tTotals('discounts')}</dt>
                  <dd className="font-mono tabular-nums">
                    {MINUS} {money(discounts)}
                  </dd>
                </div>
              )}
              <div className="flex items-baseline justify-between gap-4 border-t-2 border-[var(--color-text)] pt-2">
                <dt className="text-sm font-semibold text-[var(--color-text)]">{tTotals('total')}</dt>
                <dd className="font-mono text-lg font-semibold tabular-nums text-[var(--color-text)]">{money(totalAmount)}</dd>
              </div>
            </dl>
          )}
        </section>

        {/* Pagos */}
        <section className="px-5 py-4 sm:px-8">
          <div className="flex items-center justify-between gap-3">
            <h2 className={LABEL}>{tPayments('title')}</h2>
            {canRegisterPayment && (
              <Button variant="accent" size="sm" onClick={() => setShowPaymentForm(true)}>
                <Icon name="plus" className="h-4 w-4" strokeWidth={2} />
                {tPayments('registerPayment')}
              </Button>
            )}
          </div>

          {payments.length === 0 ? (
            <p className="mt-2 text-sm text-[var(--color-muted)]">{tPayments('empty')}</p>
          ) : (
            <ul className="mt-2 divide-y divide-[var(--color-border)]">
              {payments.map((p) => {
                const received = p.receivedBy
                  ? [
                      tPayments('receivedByLabel', { who: tCash(`receivers.${p.receivedBy}`) }),
                      p.account?.name,
                      p.inCustody ? tPayments('inCustodyShort') : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : null;
                const voided = Boolean(p.voidedAt);
                const voidable = !voided && canAct && !readOnly && p.method !== 'AplicacionDeposito';
                const canVoid = voidable && p.id === lastActiveId;
                const showActions = !voided && (p.receipt || (canCompensate && p.receivedBy === 'Locador') || canVoid);
                return (
                  <li key={p.id} className={cn('py-2.5', voided && 'opacity-70')}>
                    <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
                      <p className="w-full font-mono text-xs tabular-nums text-[var(--color-muted)] sm:w-40 sm:pt-0.5">
                        {formatDate(p.paidAt, 'long')}
                      </p>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm text-[var(--color-text)]">
                          {tMethods(p.method)}
                          {p.reference && <span className="text-[var(--color-muted)]"> · {p.reference}</span>}
                        </p>
                        {received && <p className="mt-0.5 text-xs text-[var(--color-muted)]">{received}</p>}
                      </div>
                      <p className={cn('ml-auto whitespace-nowrap font-mono text-sm tabular-nums text-[var(--color-text)]', voided && 'line-through')}>
                        {money(p.amount)}
                      </p>
                    </div>
                    {voided && (
                      <p className="mt-1 text-xs font-medium sm:ml-[10.75rem]" style={{ color: 'color-mix(in oklab, var(--color-danger) 75%, var(--color-text))' }}>
                        {tPayments('voidedOn', { date: formatLocalDate(p.voidedAt, 'long'), reason: p.voidReason ?? '' })}
                      </p>
                    )}
                    {(p.compensations ?? []).length > 0 && (
                      <ul className="mt-1 space-y-0.5 text-xs text-[var(--color-muted)] sm:ml-[10.75rem]" aria-label={tComp('listLabel')}>
                        {(p.compensations ?? []).map((c) => (
                          <li key={c.id}>
                            {tComp('item', {
                              from: lessorName(c.fromLessorId),
                              to: lessorName(c.toLessorId),
                              amount: formatMoneyFixed(c.amount, data.currency),
                            })}
                            {c.voidedAt && <> · {tComp('voided')}</>}
                          </li>
                        ))}
                      </ul>
                    )}
                    {showActions && (
                      <div className="mt-2 flex flex-wrap gap-1.5 sm:ml-[10.75rem]">
                        {p.receipt && <PaymentReceiptButton receipt={p.receipt} />}
                        {canCompensate && p.receivedBy === 'Locador' && (
                          <Button variant="secondary" size="sm" onClick={() => setCompensating(p.id)}>
                            {tComp('register')}
                          </Button>
                        )}
                        {canVoid && (
                          <Button variant="ghost" size="sm" onClick={() => setVoiding(p)}>
                            {tPayments('void')}
                          </Button>
                        )}
                      </div>
                    )}
                    {voidable && !canVoid && (
                      <p className="mt-1 text-xs text-[var(--color-muted)] sm:ml-[10.75rem]">{tPayments('voidNotLast')}</p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {!isVoided && (
            <dl className="mt-3 sm:ml-auto sm:max-w-xs">
              <div className="flex items-baseline justify-between gap-4 border-t border-[var(--color-border)] pt-2">
                <dt className="text-sm font-medium text-[var(--color-text)]">{tPayments('remainingBalance')}</dt>
                <dd
                  className={cn('text-right font-mono tabular-nums', !hasBalance ? 'text-sm font-medium' : 'text-lg font-semibold text-[var(--color-text)]')}
                  style={!hasBalance ? { color: 'color-mix(in oklab, var(--color-success) 80%, var(--color-text))' } : undefined}
                >
                  {!hasBalance ? tPayments('fullyPaid') : money(remainingBalance)}
                </dd>
              </div>
            </dl>
          )}
        </section>

        {/* Seguimiento */}
        <footer className="border-t border-dashed border-[var(--color-border)] bg-[var(--color-surface-sunken)] px-5 py-4 sm:px-8">
          <h2 className={LABEL}>{tDoc('timeline')}</h2>
          <ol className="mt-2 grid gap-2 sm:grid-cols-3">
            {steps.map((step) => (
              <li key={step.key} className="flex items-start gap-2">
                <span
                  aria-hidden="true"
                  className={cn(
                    'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                    step.at
                      ? 'border-[var(--color-success)] bg-[var(--color-success)] text-white'
                      : 'border-[var(--color-border)] bg-[var(--color-surface)]',
                  )}
                >
                  {step.at && <Icon name="check" className="h-2.5 w-2.5" strokeWidth={3} />}
                </span>
                <div>
                  <p className={cn('text-sm', step.at ? 'text-[var(--color-text)]' : 'text-[var(--color-muted)]')}>{step.label}</p>
                  <p className="text-xs text-[var(--color-muted)]">{step.at ? formatLocalDate(step.at, 'long') : tDoc('pendingStep')}</p>
                </div>
              </li>
            ))}
          </ol>
        </footer>
      </article>

      {/* Monto a pagar en una fecha, con los punitorios devengados */}
      {canRegisterPayment && (
        <PayoffPanel
          liquidacionId={liquidacionId}
          currency={data.currency}
          onPay={(amount, date) => setPayoff({ amount, date })}
        />
      )}

      <p className="text-xs text-[var(--color-muted)]">
        {tDetail('updatedAt')}: {formatLocalDate(data.updatedAt, 'long')}
      </p>

      {/* Alta y edición de un concepto */}
      <Dialog open={showLineItemForm} onClose={() => setShowLineItemForm(false)} size="sm" busy={actionLoading === 'lineItem'}>
        <form onSubmit={handleSaveLineItem}>
          <DialogHeader>
            <h3 className="text-base font-semibold text-[var(--color-text)]">
              {editingLineItem ? t('lineItemForm.editTitle') : t('lineItemForm.title')}
            </h3>
          </DialogHeader>
          <DialogBody className="space-y-4">
            <label className="block text-xs font-medium text-[var(--color-muted)]">
              {t('lineItemForm.type')}
              <select value={liType} onChange={(e) => setLiType(e.target.value)} className={FIELD} required>
                <option value="">{tLineItems('selectType')}</option>
                {Object.values(LineItemType).map((t2) => (
                  <option key={t2} value={t2}>{tTypes(t2)}</option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-medium text-[var(--color-muted)]">
              {t('lineItemForm.description')}
              <input
                type="text"
                value={liDescription}
                onChange={(e) => setLiDescription(e.target.value)}
                placeholder={tLineItems('descriptionPlaceholder')}
                className={FIELD}
                required
              />
            </label>
            <label className="block text-xs font-medium text-[var(--color-muted)]">
              {t('lineItemForm.amount')}
              <AmountInput
                spec={{ ...MONEY, currency: data?.currency }}
                value={liAmount}
                onChange={(next) => {
                  setLiAmount(next);
                  setLiInvalid(false);
                }}
                aria-invalid={liInvalid || undefined}
                placeholder={locale === 'en' ? '0.00' : '0,00'}
                className={cn(FIELD, 'font-mono tabular-nums')}
                required
              />
            </label>
            {lineItemError && (
              <p role="alert" className="text-sm" style={toneStyle('danger')}>
                {lineItemError}
              </p>
            )}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="secondary" size="sm" onClick={() => setShowLineItemForm(false)}>
              {t('lineItemForm.cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={actionLoading === 'lineItem'}>
              {actionLoading === 'lineItem' && <Spinner className="w-3 h-3 text-white" />}
              {t('lineItemForm.save')}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>

      {/* PaymentForm modal */}
      <PaymentForm
        open={showPaymentForm || payoff !== null}
        liquidacionId={liquidacionId}
        remainingBalance={remainingBalance}
        currency={data.currency}
        initialAmount={payoff?.amount}
        initialPaidAt={payoff?.date}
        settlePenalties={payoff !== null}
        onSuccess={() => {
          setShowPaymentForm(false);
          setPayoff(null);
          setFeedback({ type: 'success', msg: tPayments('registerSuccess') });
          void fetchData();
        }}
        onClose={() => {
          setShowPaymentForm(false);
          setPayoff(null);
        }}
      />

      {voiding && (
        <VoidPaymentDialog
          liquidacionId={liquidacionId}
          payment={{ id: voiding.id, amount: String(voiding.amount), paidAt: voiding.paidAt, receipt: voiding.receipt?.label ?? null }}
          currency={data.currency}
          onClose={() => setVoiding(null)}
          onVoided={() => {
            setVoiding(null);
            setBlocking(null);
            setFeedback({ type: 'success', msg: tPayments('voidSuccess') });
            void fetchData();
          }}
        />
      )}

      {compensating && (
        <CompensationDialog
          paymentId={compensating}
          lessors={lessorOptions}
          currency={data.currency}
          onClose={() => setCompensating(null)}
          onDone={() => void fetchData()}
        />
      )}
    </div>
  );
}
