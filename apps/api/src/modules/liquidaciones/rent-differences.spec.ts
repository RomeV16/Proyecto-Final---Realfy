import { rentDifferences } from './rent-differences';
import type { MonthDifferenceInput } from './rent-differences';

describe('la diferencia de alquiler de cada mes', () => {
  const month = (over: Partial<MonthDifferenceInput> = {}): MonthDifferenceInput => ({
    period: '2026-12',
    expected: { rent: '112000.00', discounts: '0.00' },
    base: '110000.00',
    charged: '0.00',
    settled: false,
    ...over,
  });

  it('es lo que corresponde hoy menos lo que correspondía al aprobar menos lo ya cobrado, con signo', () => {
    expect(rentDifferences([month()])).toEqual([
      { period: '2026-12', status: 'pending', amount: '2000.00', expected: '112000.00', base: '110000.00' },
    ]);
    expect(rentDifferences([month({ charged: '2000' })])[0]).toMatchObject({ status: 'balanced', amount: '0.00' });
    expect(rentDifferences([month({ base: '112000' })])[0]).toMatchObject({ status: 'balanced' });
    expect(rentDifferences([month({ base: '113000.50' })])[0]).toMatchObject({ status: 'pending', amount: '-1000.50' });
  });

  it('CP-2408 — se mide neto de las bonificaciones: con una del 10 % la diferencia es la del alquiler neto', () => {
    const tenPct = month({ expected: { rent: '112000.00', discounts: '11200.00' }, base: '99000.00' });
    expect(rentDifferences([tenPct])[0]).toMatchObject({ status: 'pending', amount: '1800.00', expected: '100800.00', base: '99000.00' });
    expect(rentDifferences([{ ...tenPct, charged: '1800.00' }])[0]).toMatchObject({ status: 'balanced', amount: '0.00' });
  });

  it('un mes sin liquidación emitida espera, uno con la suya anulada se informa aparte y uno saldado no lleva nada', () => {
    expect(rentDifferences([month({ base: null })])[0]).toMatchObject({ status: 'waiting', amount: '0.00', base: null });
    expect(rentDifferences([month({ base: null, annulled: true, charged: '2000' })])[0]).toMatchObject({ status: 'annulled', amount: '0.00' });
    expect(rentDifferences([month({ settled: true })])[0]).toMatchObject({ status: 'settled', amount: '0.00' });
  });
});

/**
 * Prueba de propiedades contra una verdad escrita aparte. El modelo reproduce la generación, el
 * ajuste aplicado (a tiempo o tarde, con o sin cobro retroactivo de lo emitido), la corrección de un
 * provisorio, el recálculo de borradores, editar, bonificar a mano, restablecer, confirmar (con o
 * sin «cobrar la diferencia con el definitivo»), aprobar, enviar, cobrar, anular un cobro, anular,
 * borrar, quitar un renglón de diferencia, saldar, cancelar o cobrar por adelantado un cargo, y el
 * fin del contrato con la acción explícita sobre lo que queda pendiente. La cuenta del modelo llama
 * a `rentDifferences` real con los meses que arma el servicio (cada definitivo cubre hasta el
 * siguiente cambio de alquiler; la base es lo que correspondía al aprobar; sin retroactivo, un mes
 * aprobado antes del provisorio no se corrige). La verdad no usa esa cuenta: para cada mes emitido,
 * lo cobrado tiene que ser el definitivo neto (o lo aprobado, sin retroactivo ni provisorio) más la
 * desviación que alguien confirmó, salvo un mes saldado o con un cargo cancelado.
 */
describe('la cuenta de diferencias en secuencias al azar, contra una verdad aparte', () => {
  const r2 = (x: number) => Math.round(x * 100) / 100;
  const UNBILLED = new Set(['Borrador', 'Revision', 'Anulada']);
  const N = 10;

  interface Adj { id: number; month: number; amount: number; prov: boolean; finalOf: number | null; appliedAt: number }
  interface Charge { id: number; fp: number; amt: number; status: 'Pendiente' | 'Imputado' | 'CobradoAnticipado' | 'Anulado'; liq: number | null }
  interface Built { rent: number; disc: number[]; prov: boolean }
  interface Liq {
    m: number;
    status: string;
    rent: number;
    disc: number[];
    mdisc: number[];
    diffs: { fp: number; signed: number }[];
    late: { fp: number; amt: number }[];
    edited: boolean;
    isProv: boolean;
    conf: { fp: string; dev: number; box: boolean } | null;
    expHash: string;
    approvedNet?: number;
    approvedAt?: number;
    approvedOwn?: number;
    confAtApproval?: { dev: number; box: boolean } | null;
    provAtApproval?: boolean;
  }
  interface World {
    retro: boolean;
    pct: number;
    fixed: number;
    end: number;
    adj: Adj[];
    liqs: Record<number, Liq>;
    charges: Charge[];
    settled: Set<number>;
    seq: number;
    clock: number;
  }

  function rng(seed: number) {
    let s = seed >>> 0;
    return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  }

  const world = (cfg: { retro: boolean; pct: number; fixed: number; end: number }): World => ({
    ...cfg,
    adj: [],
    liqs: {},
    charges: [],
    settled: new Set(),
    seq: 1,
    clock: 1,
  });
  function rentAt(w: World, m: number, adjs = w.adj) {
    const ms = adjs.filter((a) => a.month <= m).sort((a, b) => a.month - b.month || Number(b.prov) - Number(a.prov));
    const last = ms[ms.length - 1];
    return last ? { amount: last.amount, prov: last.prov } : { amount: 100000, prov: false };
  }
  function built(w: World, m: number, adjs = w.adj): Built | null {
    if (m >= w.end) return null;
    const r = rentAt(w, m, adjs);
    const disc: number[] = [];
    if (w.pct) disc.push(r2(r.amount * w.pct));
    if (w.fixed) disc.push(Math.min(w.fixed, r.amount));
    return { rent: r.amount, disc, prov: r.prov };
  }
  const net = (b: Built | null) => (b ? r2(b.rent - b.disc.reduce((a, x) => a + x, 0)) : 0);
  const ownNet = (l: Liq) => r2(l.rent - [...l.disc, ...l.mdisc].reduce((a, x) => a + x, 0));
  const key = (b: Built | null) => JSON.stringify(b ? [b.rent, [...b.disc].sort()] : []);
  const has = (l: Liq) => JSON.stringify([l.rent, [...l.disc, ...l.mdisc].sort()]);
  const conforming = (w: World, l: Liq) => {
    const b = built(w, l.m);
    return b !== null && key(b) === has(l);
  };
  const fpOf = (w: World, l: Liq) => key(built(w, l.m)) + has(l);

  // ── El servicio: los meses que arma `rentDifferenceMonths` y la función pura real ──
  function ledger(w: World, upTo: number) {
    const finals = w.adj.filter((a) => a.finalOf !== null).sort((a, b) => a.month - b.month);
    const rows: (MonthDifferenceInput & { p: number })[] = [];
    for (const f of finals) {
      const prov = w.adj.find((a) => a.id === f.finalOf)!;
      const next = w.adj.filter((a) => a.finalOf === null && a.id !== prov.id && a.month > f.month).map((a) => a.month);
      const end = Math.min(upTo, w.end, ...next);
      for (let p = f.month; p < end; p++) {
        const b = built(w, p);
        if (!b) continue;
        const own = w.liqs[p];
        const liq = own && !UNBILLED.has(own.status) ? own : null;
        // Sin retroactivo, un mes aprobado antes de que existiera el provisorio no se corrige.
        if (liq && !w.retro && liq.approvedAt! < prov.appliedAt) continue;
        let charged = 0;
        for (const l of Object.values(w.liqs)) {
          if (l.status === 'Anulada') continue;
          for (const d of l.diffs) if (d.fp === p) charged += d.signed;
          for (const d of l.late) if (d.fp === p) charged += d.amt;
        }
        for (const c of w.charges) if ((c.status === 'Pendiente' || c.status === 'CobradoAnticipado') && c.fp === p) charged += c.amt;
        rows.push({
          p,
          period: String(p),
          expected: { rent: String(b.rent), discounts: String(b.disc.reduce((a, x) => a + x, 0)) },
          base: liq ? String(liq.approvedNet) : null,
          charged: String(r2(charged)),
          settled: w.settled.has(p) || w.charges.some((c) => c.status === 'Anulado' && c.fp === p),
          annulled: !liq && own?.status === 'Anulada',
        });
      }
    }
    const out = rentDifferences(rows);
    return rows.map((r, i) => ({ ...out[i], p: r.p }));
  }

  function gen(w: World, m: number) {
    if (w.liqs[m] || m >= w.end || m >= N) return false;
    const b = built(w, m)!;
    const diffs = ledger(w, m)
      .filter((x) => x.status === 'pending')
      .map((x) => ({ fp: x.p, signed: Number(x.amount) }));
    const late: { fp: number; amt: number }[] = [];
    for (const c of w.charges) {
      if (c.status !== 'Pendiente') continue;
      c.status = 'Imputado';
      c.liq = m;
      late.push({ fp: c.fp, amt: c.amt });
    }
    w.liqs[m] = { m, status: 'Borrador', rent: b.rent, disc: [...b.disc], mdisc: [], diffs, late, edited: false, isProv: b.prov, conf: null, expHash: key(b) };
    return true;
  }
  function applyAdj(w: World, month: number, amount: number, prov: boolean) {
    if (w.adj.some((a) => a.month === month && a.prov === prov && a.finalOf === null)) return false;
    const without = [...w.adj];
    w.adj.push({ id: w.seq++, month, amount, prov, finalOf: null, appliedAt: w.clock++ });
    for (const l of Object.values(w.liqs)) {
      if (l.m < month || !['Borrador', 'Revision'].includes(l.status)) continue;
      const b = built(w, l.m)!;
      if (conforming(w, l) || l.expHash === key(b)) {
        l.expHash = key(b);
        continue;
      }
      if (!l.edited) {
        l.rent = b.rent;
        l.isProv = b.prov;
      }
      l.disc = [...b.disc];
      l.expHash = key(b);
      if (l.conf && l.conf.fp !== fpOf(w, l)) l.conf = null;
    }
    if (w.retro) {
      for (const l of Object.values(w.liqs)) {
        if (l.m < month || UNBILLED.has(l.status)) continue;
        const b = built(w, l.m);
        if (l.expHash === key(b) || conforming(w, l)) continue;
        const delta = r2(net(b) - net(built(w, l.m, without)));
        if (delta !== 0) w.charges.push({ id: w.seq++, fp: l.m, amt: delta, status: 'Pendiente', liq: null });
      }
    }
    return true;
  }
  function correct(w: World, D: number) {
    const p = w.adj.find((a) => a.prov && !w.adj.some((f) => f.finalOf === a.id));
    if (!p) return false;
    w.adj.push({ id: w.seq++, month: p.month, amount: D, prov: false, finalOf: p.id, appliedAt: w.clock++ });
    return true;
  }
  const draft = (w: World, m: number) => (w.liqs[m] && ['Borrador', 'Revision'].includes(w.liqs[m].status) ? w.liqs[m] : null);
  const invalidate = (w: World, l: Liq) => {
    if (l.conf && l.conf.fp !== fpOf(w, l)) l.conf = null;
  };
  function editRent(w: World, m: number, amt: number) {
    const l = draft(w, m);
    if (!l) return false;
    l.rent = amt;
    l.edited = true;
    invalidate(w, l);
    return true;
  }
  function addDisc(w: World, m: number, amt: number) {
    const l = draft(w, m);
    if (!l) return false;
    l.mdisc.push(amt);
    invalidate(w, l);
    return true;
  }
  function restore(w: World, m: number) {
    const l = draft(w, m);
    if (!l || conforming(w, l) || !built(w, m)) return false;
    const b = built(w, m)!;
    Object.assign(l, { rent: b.rent, disc: [...b.disc], mdisc: [], edited: false, isProv: b.prov, conf: null, expHash: key(b) });
    return true;
  }
  /** Confirmar; `box` es «cobrar la diferencia con el definitivo», que solo se ofrece en un provisorio corregido. */
  function confirm(w: World, m: number, box = false) {
    const l = draft(w, m);
    if (!l || conforming(w, l) || !built(w, m)) return false;
    const b = built(w, m)!;
    const provisionalCorrection = l.isProv && !b.prov;
    if (box && !provisionalCorrection) return false;
    l.conf = { fp: fpOf(w, l), dev: r2(ownNet(l) - net(b)), box };
    return true;
  }
  function approve(w: World, m: number) {
    const l = draft(w, m);
    if (!l || !built(w, m)) return false;
    if (!conforming(w, l) && !(l.conf && l.conf.fp === fpOf(w, l))) return false;
    l.status = 'Aprobada';
    const b = built(w, m)!;
    l.approvedNet = l.conf?.box ? ownNet(l) : net(b);
    l.approvedAt = w.clock++;
    l.confAtApproval = conforming(w, l) ? null : l.conf;
    l.provAtApproval = coveredByProvisional(w, m);
    return true;
  }
  const send = (w: World, m: number) => {
    const l = w.liqs[m];
    if (!l || l.status !== 'Aprobada') return false;
    l.status = 'Enviada';
    return true;
  };
  const pay = (w: World, m: number) => {
    const l = w.liqs[m];
    if (!l || l.status !== 'Enviada') return false;
    l.status = 'Pagada';
    return true;
  };
  const voidPay = (w: World, m: number) => {
    const l = w.liqs[m];
    if (!l || l.status !== 'Pagada') return false;
    l.status = 'Enviada';
    return true;
  };
  function release(w: World, l: Liq) {
    for (const c of w.charges) if (c.status === 'Imputado' && c.liq === l.m) Object.assign(c, { status: 'Pendiente', liq: null });
  }
  function annul(w: World, m: number) {
    const l = w.liqs[m];
    if (!l || ['Anulada', 'Pagada'].includes(l.status)) return false;
    l.status = 'Anulada';
    release(w, l);
    return true;
  }
  function del(w: World, m: number) {
    const l = draft(w, m);
    if (!l) return false;
    release(w, l);
    delete w.liqs[m];
    return true;
  }
  function settle(w: World, m: number) {
    const x = ledger(w, m + 1).find((d) => d.p === m);
    if (!x || !['pending', 'waiting'].includes(x.status)) return false;
    w.settled.add(m);
    return true;
  }
  function removeDiff(w: World, m: number) {
    const l = draft(w, m);
    if (!l || !l.diffs.length) return false;
    l.diffs.shift();
    return true;
  }
  function chargeStatus(w: World, status: 'Anulado' | 'CobradoAnticipado') {
    const c = w.charges.find((x) => x.status === 'Pendiente');
    if (!c) return false;
    c.status = status;
    return true;
  }
  /** Sin próxima liquidación: lo pendiente se convierte en un cargo al inquilino (la acción explícita). */
  function close(w: World) {
    for (const d of ledger(w, N)) if (d.status === 'pending') w.charges.push({ id: w.seq++, fp: d.p, amt: Number(d.amount), status: 'Pendiente', liq: null });
  }

  // ── La verdad: no usa la cuenta ──
  function coveredByProvisional(w: World, m: number) {
    const r = rentAt(w, m, w.adj.filter((a) => a.finalOf === null));
    return r.prov;
  }
  function truth(w: World) {
    const rows: { m: number; collected: number; target: number | null }[] = [];
    for (let m = 0; m < N; m++) {
      const l = w.liqs[m];
      if (!l || UNBILLED.has(l.status)) continue;
      let collected = ownNet(l);
      for (const o of Object.values(w.liqs)) {
        if (o.status === 'Anulada') continue;
        for (const d of o.diffs) if (d.fp === m) collected += d.signed;
        for (const d of o.late) if (d.fp === m) collected += d.amt;
      }
      for (const c of w.charges) if ((c.status === 'Pendiente' || c.status === 'CobradoAnticipado') && c.fp === m) collected += c.amt;
      collected = r2(collected);
      const defNet = net(built(w, m));
      // La desviación que alguien confirmó se respeta, salvo que pidió cobrar la diferencia con el definitivo.
      const conf = l.confAtApproval;
      const dev = conf && !conf.box ? conf.dev : 0;
      const cov = coveredByProvisional(w, m);
      let target: number | null;
      if (w.settled.has(m) || w.charges.some((c) => c.status === 'Anulado' && c.fp === m)) target = null;
      else if (cov && !w.retro && !l.provAtApproval) target = r2(l.approvedNet! + dev);
      else if (cov || w.retro) target = r2(defNet + dev);
      else target = r2(l.approvedNet! + dev);
      rows.push({ m, collected, target });
    }
    return rows;
  }

  function emit(w: World, m: number) {
    if (!approve(w, m)) {
      confirm(w, m);
      approve(w, m);
    }
    send(w, m);
  }

  function simulate(seed: number) {
    const rand = rng(seed);
    const pick = <T>(a: readonly T[]) => a[Math.floor(rand() * a.length)];
    const w = world({ retro: rand() < 0.6, pct: pick([0, 0, 0.1, 0.15]), fixed: pick([0, 0, 5000]), end: pick([10, 10, 10, 6]) });
    const lateProv = rand() < 0.3;
    if (!lateProv) applyAdj(w, 2, 110000, true);
    let cursor = 0;
    const steps = 6 + Math.floor(rand() * 24);
    for (let i = 0; i < steps; i++) {
      const m = Math.floor(rand() * Math.min(cursor + 1, N));
      const op = pick([
        'gen', 'gen', 'gen', 'correct', 'edit', 'disc', 'restore', 'confirm', 'confirmBox', 'approve', 'approve', 'send', 'send',
        'pay', 'void', 'annul', 'del', 'settle', 'rmdiff', 'cancel', 'prepay', 'late', 'lateprov',
      ] as const);
      if (op === 'gen' && gen(w, cursor)) cursor++;
      else if (op === 'correct') correct(w, pick([112000, 107000, 110370.55]));
      else if (op === 'edit') editRent(w, m, pick([112000, 105000, 110000]));
      else if (op === 'disc') addDisc(w, m, pick([3000, 1000]));
      else if (op === 'restore') restore(w, m);
      else if (op === 'confirm') confirm(w, m);
      else if (op === 'confirmBox') confirm(w, m, true);
      else if (op === 'approve') approve(w, m);
      else if (op === 'send') send(w, m);
      else if (op === 'pay') pay(w, m);
      else if (op === 'void') voidPay(w, m);
      else if (op === 'annul') annul(w, m);
      else if (op === 'del' && del(w, m) && m === cursor - 1) cursor--;
      else if (op === 'settle') settle(w, m);
      else if (op === 'rmdiff') removeDiff(w, m);
      else if (op === 'cancel') chargeStatus(w, 'Anulado');
      else if (op === 'prepay') chargeStatus(w, 'CobradoAnticipado');
      else if (op === 'late') applyAdj(w, 6, 115000, false);
      else if (op === 'lateprov' && lateProv) applyAdj(w, 2, 110000, true);
    }
    if (lateProv && !w.adj.some((a) => a.prov)) applyAdj(w, 2, 110000, true);
    // Cierre: se generan y emiten todos los meses (confirmando lo que haga falta) y, si queda una
    // diferencia sin próxima liquidación, se la convierte en un cargo.
    for (let round = 0; round < 3; round++) {
      for (let m = 0; m < N; m++) {
        gen(w, m);
        if (w.liqs[m] && ['Borrador', 'Revision', 'Aprobada'].includes(w.liqs[m].status)) emit(w, m);
      }
    }
    close(w);
    return w;
  }

  it('CP-2720 — en 40.000 secuencias (dos semillas), lo cobrado por cada mes es lo que corresponde, y nada queda pendiente sin aviso', () => {
    const broken: unknown[] = [];
    for (const base of [4242, 90210]) {
      for (let run = 0; run < 20000; run++) {
        const seed = base * 100000 + run;
        const w = simulate(seed);
        for (const r of truth(w)) {
          if (r.target !== null && Math.abs(r.collected - r.target) > 0.005) broken.push({ seed, ...r });
        }
        if (ledger(w, N).some((d) => d.status === 'pending')) broken.push({ seed, pendingLeft: true });
      }
    }
    expect(broken.slice(0, 5)).toEqual([]);
    expect(broken).toHaveLength(0);
  });
});
