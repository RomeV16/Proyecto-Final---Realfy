import Decimal from 'decimal.js';
import { CustodyRow, PAYMENT_VOID_SOURCE, planCustodyVoid } from './custody-replay';

/**
 * Propiedades de la anulación en la custodia (N1, R1; CP-1896). Un mundo chico escribe los
 * movimientos como los escribe el sistema (cobro, entrega, compensación desde la custodia y la
 * anulación con `planCustodyVoid`) y una verdad independiente lleva los lotes por orden de
 * llegada. Después de cada paso se comprueban los invariantes:
 * - ninguna custodia queda negativa ni distinta de lo realmente retenido;
 * - caja más custodias es lo recibido menos lo entregado;
 * - la cuenta del locador es lo debido por cobros vigentes menos lo entregado;
 * - nada se entrega dos veces (la custodia nunca tiene más que lo retenido).
 */

interface Row extends CustodyRow {
  accountId: string;
}
interface Lot {
  account: string;
  pid: string;
  remaining: number;
  voided: boolean;
}
interface Pay {
  active: boolean;
  receivedBy: 'Inmobiliaria' | 'Locador';
  total: number;
  voidedAt?: Date;
}

class World {
  private t = 0;
  rows: Row[] = [];
  ledger: { personId: string; amount: number; sourceType: string; sourceId: string }[] = [];
  comps = new Map<string, string>();
  pays = new Map<string, Pay>();
  covers = new Map<string, string>();
  lots: Lot[] = [];
  outs = new Map<string, { lot: Lot; cut: number }[]>();
  received = 0;
  delivered = 0;
  private ids = 0;

  now() {
    this.t += 1;
    return new Date(Date.UTC(2026, 0, 1) + this.t * 1000);
  }
  id(prefix: string) {
    this.ids += 1;
    return `${prefix}${String(this.ids).padStart(5, '0')}`;
  }
  balance(account: string) {
    return this.rows
      .filter((r) => r.accountId === account)
      .reduce((acc, r) => acc + (r.direction === 'In' ? 1 : -1) * Number(r.amount), 0);
  }
  move(at: Date, accountId: string, direction: 'In' | 'Out', amount: number, sourceType: string, sourceId: string | null) {
    const row: Row = { id: this.id('m'), createdAt: at, accountId, direction, amount, sourceType, sourceId };
    this.rows.push(row);
    return row;
  }
  paymentOf = (r: CustodyRow) => (r.sourceType === 'Payment' ? r.sourceId : r.sourceType === 'Compensation' ? (this.comps.get(r.sourceId!) ?? null) : null);

  pay(pid: string, lessors: [string, number][], opts: { custody?: boolean; comm?: number; receivedBy?: 'Inmobiliaria' | 'Locador' } = {}) {
    const at = this.now();
    const comm = opts.comm ?? 0;
    const receivedBy = opts.receivedBy ?? 'Inmobiliaria';
    const total = comm + lessors.reduce((a, [, s]) => a + s, 0);
    this.pays.set(pid, { active: true, receivedBy, total });
    if (receivedBy === 'Inmobiliaria') {
      const agency = comm + (opts.custody ? 0 : lessors.reduce((a, [, s]) => a + s, 0));
      if (agency > 0) this.move(at, 'caja', 'In', agency, 'Payment', pid);
      if (opts.custody) {
        for (const [p, share] of lessors) {
          this.move(at, `custodia:${p}`, 'In', share, 'Payment', pid);
          this.lots.push({ account: `custodia:${p}`, pid, remaining: share, voided: false });
        }
      }
      this.received += total;
    }
    for (const [p, share] of lessors) this.ledger.push({ personId: p, amount: share, sourceType: 'Payment', sourceId: pid });
    if (receivedBy === 'Locador') this.ledger.push({ personId: lessors[0][0], amount: lessors[0][1] - total, sourceType: 'Payment', sourceId: pid });
  }

  private take(account: string, rowId: string, amount: number) {
    let left = amount;
    const alloc: { lot: Lot; cut: number }[] = [];
    for (const lot of this.lots.filter((l) => l.account === account && !l.voided)) {
      if (left === 0) break;
      const cut = Math.min(lot.remaining, left);
      if (cut > 0) {
        lot.remaining -= cut;
        left -= cut;
        alloc.push({ lot, cut });
      }
    }
    this.outs.set(rowId, alloc);
  }

  deliver(p: string, amount: number): boolean {
    const account = `custodia:${p}`;
    if (amount <= 0 || this.balance(account) < amount) return false;
    const row = this.move(this.now(), account, 'Out', amount, 'CustodyDelivery', null);
    this.ledger.push({ personId: p, amount: -amount, sourceType: 'Delivery', sourceId: row.id });
    this.take(account, row.id, amount);
    this.delivered += amount;
    return true;
  }

  compensate(cid: string, pid: string, from: string, to: string, amount: number): boolean {
    const pay = this.pays.get(pid);
    const account = `custodia:${from}`;
    if (!pay?.active || pay.receivedBy !== 'Locador' || amount <= 0 || this.balance(account) < amount) return false;
    this.comps.set(cid, pid);
    const at = this.now();
    const out = this.move(at, account, 'Out', amount, 'Compensation', cid);
    this.move(at, 'caja', 'In', amount, 'Compensation', cid);
    this.take(account, out.id, amount);
    this.ledger.push({ personId: from, amount: -amount, sourceType: 'Compensation', sourceId: cid });
    this.ledger.push({ personId: to, amount, sourceType: 'Compensation', sourceId: cid });
    return true;
  }

  /** La anulación como la escribe el servicio, con el plan de la función pura en cada custodia. */
  void(pid: string) {
    const pay = this.pays.get(pid)!;
    const ownComps = [...this.comps].filter(([, p]) => p === pid).map(([c]) => c);
    const mine = (r: Row) => (r.sourceType === 'Payment' && r.sourceId === pid) || (r.sourceType === 'Compensation' && ownComps.includes(r.sourceId!));
    const movements = this.rows.filter(mine);
    const voided = [...this.pays].filter(([, p]) => !p.active).map(([paymentId, p]) => ({ paymentId, at: p.voidedAt! }));
    const plans = new Map(
      [...new Set(movements.filter((m) => m.accountId.startsWith('custodia:')).map((m) => m.accountId))].map((account) => [
        account,
        planCustodyVoid({ rows: this.rows.filter((r) => r.accountId === account), paymentOf: this.paymentOf, voided }, pid),
      ]),
    );
    const at = this.now();
    for (const m of movements) {
      const plan = plans.get(m.accountId);
      const inflow = plan?.inflows.get(m.id);
      const outflow = plan?.outflows.get(m.id);
      const opposite = m.direction === 'In' ? 'Out' : 'In';
      if (inflow) {
        if (inflow.held.gt(0)) this.move(at, m.accountId, opposite, inflow.held.toNumber(), PAYMENT_VOID_SOURCE, pid);
        if (inflow.delivered.gt(0)) {
          this.move(at, 'caja', 'Out', inflow.delivered.toNumber(), PAYMENT_VOID_SOURCE, pid);
          this.covers.set(pid, 'caja');
        }
      } else if (outflow) {
        if (outflow.toCustody.gt(0)) this.move(at, m.accountId, opposite, outflow.toCustody.toNumber(), PAYMENT_VOID_SOURCE, pid);
        for (const [vp, amount] of outflow.coverByPayment) {
          if (amount.gt(0)) this.move(at, this.covers.get(vp) ?? 'caja', 'In', amount.toNumber(), PAYMENT_VOID_SOURCE, pid);
        }
      } else {
        this.move(at, m.accountId, opposite, Number(m.amount), PAYMENT_VOID_SOURCE, pid);
      }
    }
    for (const e of this.ledger.filter((x) => (x.sourceType === 'Payment' && x.sourceId === pid) || (x.sourceType === 'Compensation' && ownComps.includes(x.sourceId)))) {
      this.ledger.push({ personId: e.personId, amount: -e.amount, sourceType: PAYMENT_VOID_SOURCE, sourceId: pid });
    }
    pay.active = false;
    pay.voidedAt = at;
    // Verdad: las salidas de sus compensaciones vuelven a los lotes vigentes; su lote deja de estar vigente.
    for (const m of movements.filter((x) => x.sourceType === 'Compensation' && x.direction === 'Out')) {
      for (const { lot, cut } of this.outs.get(m.id) ?? []) if (!lot.voided) lot.remaining += cut;
      this.outs.set(m.id, []);
    }
    for (const lot of this.lots.filter((l) => l.pid === pid)) {
      lot.voided = true;
      lot.remaining = 0;
    }
    if (pay.receivedBy === 'Inmobiliaria') this.received -= pay.total;
  }

  violations(): string[] {
    const errs: string[] = [];
    const custodies = [...new Set(this.rows.map((r) => r.accountId).filter((a) => a.startsWith('custodia:')))];
    for (const account of custodies) {
      const b = this.balance(account);
      const truth = this.lots.filter((l) => l.account === account && !l.voided).reduce((a, l) => a + l.remaining, 0);
      if (b < 0) errs.push(`${account} negativa: ${b}`);
      if (b !== truth) errs.push(`${account} = ${b}, retenido de verdad ${truth}`);
    }
    const total = [...new Set(this.rows.map((r) => r.accountId))].reduce((a, acc) => a + this.balance(acc), 0);
    if (total !== this.received - this.delivered) errs.push(`caja + custodias = ${total}, recibido - entregado = ${this.received - this.delivered}`);
    const active = (e: { sourceType: string; sourceId: string }) =>
      e.sourceType === 'Payment'
        ? this.pays.get(e.sourceId)!.active
        : e.sourceType === 'Compensation'
          ? this.pays.get(this.comps.get(e.sourceId)!)!.active
          : e.sourceType !== PAYMENT_VOID_SOURCE;
    for (const p of new Set(this.ledger.map((e) => e.personId))) {
      const actual = this.ledger.filter((e) => e.personId === p).reduce((a, e) => a + e.amount, 0);
      const expected = this.ledger.filter((e) => e.personId === p && active(e)).reduce((a, e) => a + e.amount, 0);
      if (actual !== expected) errs.push(`cuenta de ${p} = ${actual}, debida ${expected}`);
    }
    return errs;
  }
}

/** Generador con semilla fija (mulberry32): las secuencias se repiten igual en cada corrida. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function steps(world: World, ops: (() => unknown)[]) {
  for (const [i, op] of ops.entries()) {
    op();
    expect({ step: i, errors: world.violations() }).toEqual({ step: i, errors: [] });
  }
}

describe('custodia: plan de la anulación por orden de llegada (CP-1896)', () => {
  it('(a) cobro, entrega, anulación confirmada, cobro nuevo y anulación: la segunda no toca la caja', () => {
    const w = new World();
    steps(w, [
      () => w.pay('P1', [['A', 1000]], { custody: true }),
      () => w.deliver('A', 600),
      () => w.void('P1'),
      () => w.pay('P2', [['A', 1000]], { custody: true }),
      () => w.void('P2'),
    ]);
    expect(w.deliver('A', 1)).toBe(false);
    expect(w.balance('caja')).toBe(-600);
  });

  it('(c1) R1: anular el lote y después el cobro compensado devuelve a la caja lo que la caja cubrió', () => {
    const w = new World();
    steps(w, [
      () => w.pay('P1', [['X', 1000]], { custody: true }),
      () => w.pay('Q', [['A', 500], ['B', 500]], { receivedBy: 'Locador' }),
      () => w.compensate('C1', 'Q', 'X', 'B', 300),
      () => w.void('P1'),
      () => w.void('Q'),
    ]);
    expect(w.balance('custodia:X')).toBe(0);
    expect(w.balance('caja')).toBe(0);
    expect(w.deliver('X', 1)).toBe(false);
  });

  it('(c2) en el orden inverso también cierra', () => {
    const w = new World();
    steps(w, [
      () => w.pay('P1', [['X', 1000]], { custody: true }),
      () => w.pay('Q', [['A', 500], ['B', 500]], { receivedBy: 'Locador' }),
      () => w.compensate('C1', 'Q', 'X', 'B', 300),
      () => w.void('Q'),
      () => w.void('P1'),
    ]);
    expect(w.balance('caja')).toBe(0);
  });

  it('(c3) con un lote anterior vigente, la compensación vuelve a ese lote', () => {
    const w = new World();
    steps(w, [
      () => w.pay('P0', [['X', 1000]], { custody: true }),
      () => w.pay('P1', [['X', 1000]], { custody: true }),
      () => w.pay('Q', [['A', 500], ['B', 500]], { receivedBy: 'Locador' }),
      () => w.compensate('C1', 'Q', 'X', 'B', 300),
      () => w.deliver('X', 1000),
      () => w.void('P1'),
      () => w.void('Q'),
    ]);
    expect(w.balance('custodia:X')).toBe(300);
  });

  it('(b, d, g) dos lotes, entregas intercaladas y ciclos de anular y volver a cobrar', () => {
    const b = new World();
    steps(b, [
      () => b.pay('P1', [['A', 1000]], { custody: true }),
      () => b.pay('P2', [['A', 1000]], { custody: true }),
      () => b.deliver('A', 1500),
      () => b.void('P1'),
      () => b.void('P2'),
    ]);
    const d = new World();
    steps(d, [
      () => d.pay('P1', [['A', 1000]], { custody: true }),
      () => d.deliver('A', 300),
      () => d.pay('P2', [['A', 1000]], { custody: true }),
      () => d.deliver('A', 900),
      () => d.pay('P3', [['A', 1000]], { custody: true }),
      () => d.deliver('A', 400),
      () => d.void('P2'),
      () => d.void('P1'),
      () => d.void('P3'),
    ]);
    const g = new World();
    steps(g, [
      () => g.pay('K', [['A', 500]], { custody: true }),
      () => g.pay('P1', [['A', 1000]], { custody: true }),
      () => g.deliver('A', 1200),
      () => g.void('P1'),
      () => g.pay('P2', [['A', 1000]], { custody: true }),
      () => g.deliver('A', 300),
      () => g.void('P2'),
      () => g.pay('P3', [['A', 1000]], { custody: true }),
      () => g.void('P3'),
      () => g.void('K'),
    ]);
  });

  it('400 secuencias al azar (semilla fija) de cobro, entrega, compensación desde custodia y anulación cumplen los invariantes', () => {
    const random = rng(20261129);
    const pick = <T>(xs: T[]) => xs[Math.floor(random() * xs.length)];
    const lessors = ['A', 'B', 'X'];
    let checked = 0;
    for (let sequence = 0; sequence < 400; sequence += 1) {
      const w = new World();
      let n = 0;
      const length = 6 + Math.floor(random() * 14);
      for (let step = 0; step < length; step += 1) {
        const roll = random();
        const amount = 100 * (1 + Math.floor(random() * 10));
        const active = [...w.pays].filter(([, p]) => p.active).map(([id]) => id);
        if (roll < 0.35 || active.length === 0) {
          n += 1;
          const who = pick(lessors);
          if (random() < 0.7) w.pay(`P${n}`, random() < 0.5 ? [[who, amount]] : [[who, amount], [pick(lessors.filter((l) => l !== who)), amount / 2]], { custody: true, comm: random() < 0.5 ? 100 : 0 });
          else w.pay(`P${n}`, [[who, amount], [pick(lessors.filter((l) => l !== who)), amount]], { receivedBy: 'Locador' });
        } else if (roll < 0.6) {
          w.deliver(pick(lessors), random() < 0.2 ? 100000 : amount);
        } else if (roll < 0.75) {
          const direct = active.filter((id) => w.pays.get(id)!.receivedBy === 'Locador');
          if (direct.length) w.compensate(`C${step}-${sequence}`, pick(direct), pick(lessors), pick(lessors), amount);
        } else {
          w.void(pick(active));
        }
        const errors = w.violations();
        if (errors.length) throw new Error(`secuencia ${sequence}, paso ${step}: ${errors.join('; ')}`);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(4000);
  });

  it('el plan no cuenta los contramovimientos ni lo que no es de un cobro como lotes de nadie', () => {
    const at = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s));
    const rows: CustodyRow[] = [
      { id: 'm1', createdAt: at(1), direction: 'In', amount: '500', sourceType: 'OpeningBalance', sourceId: null },
      { id: 'm2', createdAt: at(2), direction: 'In', amount: '1000', sourceType: 'Payment', sourceId: 'P' },
      { id: 'm3', createdAt: at(3), direction: 'Out', amount: '700', sourceType: 'CustodyDelivery', sourceId: null },
      { id: 'm4', createdAt: at(4), direction: 'Out', amount: '999', sourceType: PAYMENT_VOID_SOURCE, sourceId: 'otro' },
    ];
    const plan = planCustodyVoid({ rows, paymentOf: (r) => (r.sourceType === 'Payment' ? r.sourceId : null), voided: [] }, 'P');
    expect(plan.inflows.get('m2')).toEqual({ held: new Decimal(800), delivered: new Decimal(200) });
    expect(plan.retainedAfter.toNumber()).toBe(0);
  });
});
