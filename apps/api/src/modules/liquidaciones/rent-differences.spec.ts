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
 * Prueba de propiedades con la verdad de la sexta revisión, escrita aparte de la cuenta: para cada mes
 * emitido, lo cobrado tiene que ser lo que corresponde hoy (con las reglas con que se aprobó) más la
 * desviación que alguien confirmó; con la casilla, el importe confirmado más la diferencia del
 * provisorio contra el definitivo; sin retroactivo, lo aprobado antes del provisorio no se corrige; un
 * mes saldado o con el cargo de su diferencia anulado no opina. Y la cuenta no cobra nada por un mes
 * que ningún definitivo rige (visto como se aprobó). El modelo reproduce la generación, el cargo
 * tardío, el recálculo, restablecer, confirmar con y sin casilla, aprobar (con su base), anular,
 * borrar, saldar y deshacer, convertir en cargo, anular un cargo (como saldo), cobrar por adelantado,
 * el egreso, ajustes tardíos y segundos provisorios, y convenios de porcentaje o de alquiler; la cuenta
 * llama a `rentDifferences` real con los meses que arma el servicio.
 */
describe('la cuenta de diferencias en secuencias al azar, contra la verdad de la séptima revisión', () => {
  const r2 = (x: number) => Math.round(x * 100) / 100;
  const UNBILLED = new Set(['Borrador', 'Revision', 'Anulada']);
  const EDITABLE = new Set(['Borrador', 'Revision']);
  const N = 12;

  interface Adj { id: number; month: number; amount: number; prov: boolean; finalOf: number | null; appliedAt: number }
  interface Terms { from: number; pct: number; fixed: number; override: number | null; createdAt: number }
  interface Charge { id: number; fp: number; amt: number; status: string; liq: number | null; src: 'late' | 'diff'; referenced?: boolean }
  interface Built { rent: number; disc: number[]; prov: boolean }
  interface Liq {
    m: number;
    status: string;
    rent: number;
    disc: number[];
    mdisc: number[];
    diffs: { fp: number; signed: number }[];
    late: { fp: number; amt: number; id: number }[];
    edited: boolean;
    isProv: boolean;
    conf: { fp: string; box: boolean } | null;
    expHash: string;
    approvedNet?: number | null;
    approvedAt?: number;
    T?: { at: number; expectedNet: number; own: number; box: boolean; provNet: number; legacy: boolean };
  }
  interface World {
    cfg: { R0: number; pct: number; fixed: number; end: number; retro: boolean };
    clock: number;
    adj: Adj[];
    terms: Terms[];
    liqs: Record<number, Liq>;
    charges: Charge[];
    /** Saldos: a lo sumo uno vigente por mes; el que nace de anular un cargo lo recuerda. */
    settlements: { p: number; live: boolean; chargeId?: number }[];
    seq: number;
  }

  function rng(seed: number) {
    let s = seed >>> 0;
    return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  }
  const newWorld = (cfg: World['cfg']): World => ({
    cfg,
    clock: 1,
    adj: [],
    terms: [{ from: 0, pct: cfg.pct, fixed: cfg.fixed, override: null, createdAt: 0 }],
    liqs: {},
    charges: [],
    settlements: [],
    seq: 1,
  });
  const byMonthThenProvFirst = (a: { at: number; prov: boolean }, b: { at: number; prov: boolean }) => a.at - b.at || Number(b.prov) - Number(a.prov);
  function rentAt(w: World, m: number, adjs: Adj[], terms: Terms[]) {
    const ms: { at: number; amount: number; prov: boolean }[] = [];
    for (const a of adjs) if (a.month <= m) ms.push({ at: a.month, amount: a.amount, prov: a.prov });
    for (const t of terms) if (t.override != null && t.from <= m) ms.push({ at: t.from, amount: t.override, prov: false });
    if (!ms.length) return { amount: w.cfg.R0, prov: false };
    const last = [...ms].sort(byMonthThenProvFirst).at(-1)!;
    return { amount: last.amount, prov: last.prov };
  }
  const termsAt = (terms: Terms[], m: number) =>
    [...terms].sort((a, b) => a.from - b.from || a.createdAt - b.createdAt).filter((t) => t.from <= m).at(-1);
  function built(w: World, m: number, opts: { adjs?: Adj[]; terms?: Terms[] } = {}): Built | null {
    if (m >= w.cfg.end) return null;
    const terms = opts.terms ?? w.terms;
    const r = rentAt(w, m, opts.adjs ?? w.adj, terms);
    const t = termsAt(terms, m);
    const disc: number[] = [];
    if (t?.pct) disc.push(r2(r.amount * t.pct));
    if (t?.fixed) disc.push(Math.min(t.fixed, r.amount));
    return { rent: r.amount, disc, prov: r.prov };
  }
  const net = (b: Built | null) => (b ? r2(b.rent - b.disc.reduce((a, x) => a + x, 0)) : 0);
  const byNumber = (a: number, b: number) => a - b;
  const key = (b: Built | null) => JSON.stringify(b ? [b.rent, [...b.disc].sort(byNumber)] : []);
  const has = (l: Liq) => JSON.stringify([l.rent, [...l.disc, ...l.mdisc].sort(byNumber)]);
  const conforming = (w: World, l: Liq) => {
    const b = built(w, l.m);
    return b !== null && key(b) === has(l);
  };
  const fpOf = (w: World, l: Liq) => key(built(w, l.m)) + has(l);
  const ownNet = (l: Liq) => r2(l.rent - [...l.disc, ...l.mdisc].reduce((a, x) => a + x, 0));
  const termsAsOf = (w: World, t: number | null) => (t === null ? w.terms : w.terms.filter((x) => x.createdAt <= t));

  // ── El servicio: `coveringFinal` y `rentDifferenceMonths` ──
  function covering(w: World, p: number, approvedAt: number | null, retro = true) {
    const finalOf = new Map(w.adj.filter((a) => a.finalOf !== null).map((a) => [a.finalOf!, a]));
    let latest: { at: number; rank: number; adj?: Adj } | null = null;
    const consider = (at: number, rank: number, adj?: Adj) => {
      if (!latest || at > latest.at || (at === latest.at && rank >= latest.rank)) latest = { at, rank, adj };
    };
    for (const a of w.adj) {
      if (a.finalOf !== null || a.month > p) continue;
      const corrected = retro && a.prov && finalOf.has(a.id);
      if (!corrected && approvedAt !== null && a.appliedAt > approvedAt) continue;
      consider(a.month, 0, a);
    }
    for (const t of w.terms) {
      if (t.override == null || t.from > p) continue;
      if (approvedAt !== null && t.createdAt > approvedAt) continue;
      consider(t.from, 1);
    }
    const found = latest as { adj?: Adj } | null;
    const prov = found?.adj;
    if (!prov?.prov) return null;
    const final = finalOf.get(prov.id);
    return final ? { final, prov } : null;
  }
  function ledger(w: World, upTo: number) {
    const finals = w.adj.filter((a) => a.finalOf !== null);
    if (!finals.length) return [];
    const from = Math.min(...finals.map((f) => f.month));
    const rows: (MonthDifferenceInput & { p: number; adj: number })[] = [];
    for (let p = from; p < upTo; p++) {
      const own = w.liqs[p];
      const liq = own && !UNBILLED.has(own.status) ? own : null;
      const approvedAt = liq ? liq.approvedAt! : null;
      const cover = covering(w, p, approvedAt, w.cfg.retro);
      if (!cover) continue;
      // Aprobado antes del cambio (sin base): fuera de la cuenta automática.
      if (liq && liq.approvedNet == null) continue;
      // Sin retroactivo: los aplicados hasta la aprobación y la cadena del tramo (R1).
      const visible = w.cfg.retro
        ? w.adj
        : w.adj.filter((a) => a.id === cover.final.id || a.id === cover.prov.id || approvedAt === null || a.appliedAt <= approvedAt);
      const b = built(w, p, { adjs: visible, terms: termsAsOf(w, approvedAt) });
      if (!b) continue;
      let charged = 0;
      for (const l of Object.values(w.liqs)) if (l.status !== 'Anulada') for (const d of l.diffs) if (d.fp === p) charged += d.signed;
      for (const c of w.charges) if (['Pendiente', 'CobradoAnticipado', 'Imputado'].includes(c.status) && c.fp === p) charged += c.amt;
      rows.push({
        p,
        adj: cover.final.id,
        period: String(p),
        expected: { rent: String(b.rent), discounts: String(r2(b.disc.reduce((a, x) => a + x, 0))) },
        base: liq ? String(liq.approvedNet) : null,
        charged: String(r2(charged)),
        settled: live(w, p) !== undefined,
        annulled: !liq && own?.status === 'Anulada',
      });
    }
    const out = rentDifferences(rows);
    return rows.map((r, i) => ({ ...out[i], p: r.p, adj: r.adj }));
  }

  const live = (w: World, p: number) => w.settlements.find((x) => x.p === p && x.live);

  // ── Operaciones ──
  function gen(w: World, m: number) {
    if (w.liqs[m] || m >= w.cfg.end || m >= N) return false;
    const b = built(w, m)!;
    const diffs = ledger(w, m)
      .filter((x) => x.status === 'pending')
      .map((x) => ({ fp: x.p, signed: Number(x.amount) }));
    const late: Liq['late'] = [];
    for (const c of w.charges) {
      if (c.status !== 'Pendiente') continue;
      Object.assign(c, { status: 'Imputado', liq: m });
      late.push({ fp: c.fp, amt: c.amt, id: c.id });
    }
    w.liqs[m] = { m, status: 'Borrador', rent: b.rent, disc: [...b.disc], mdisc: [], diffs, late, edited: false, isProv: b.prov, conf: null, expHash: key(b) };
    return true;
  }
  function correct(w: World, D: (p: Adj) => number) {
    const p = w.adj.find((a) => a.prov && !w.adj.some((f) => f.finalOf === a.id));
    if (!p) return false;
    w.adj.push({ id: w.seq++, month: p.month, amount: D(p), prov: false, finalOf: p.id, appliedAt: w.clock++ });
    return true;
  }
  function applyAdj(w: World, month: number, amount: number, prov: boolean) {
    if (w.adj.some((a) => a.month === month && a.finalOf === null)) return false;
    const without = [...w.adj];
    w.adj.push({ id: w.seq++, month, amount, prov, finalOf: null, appliedAt: w.clock++ });
    for (const l of Object.values(w.liqs)) {
      if (l.m < month || !EDITABLE.has(l.status)) continue;
      const b = built(w, l.m);
      if (!b) continue;
      if (conforming(w, l) || l.expHash === key(b)) {
        l.expHash = key(b);
        continue;
      }
      if (!l.edited) Object.assign(l, { rent: b.rent, isProv: b.prov });
      l.disc = [...b.disc];
      l.expHash = key(b);
      if (l.conf && l.conf.fp !== fpOf(w, l)) l.conf = null;
    }
    if (w.cfg.retro) {
      for (const l of Object.values(w.liqs)) {
        // Un mes aprobado antes del cambio no recibe cargos solo.
        if (l.m < month || UNBILLED.has(l.status) || l.approvedNet == null) continue;
        const b = built(w, l.m);
        if (l.expHash === key(b) || conforming(w, l)) continue;
        // Con las reglas con que se aprobó el mes (un convenio posterior no cambia el cargo).
        const terms = termsAsOf(w, l.approvedAt!);
        const delta = r2(net(built(w, l.m, { terms })) - net(built(w, l.m, { adjs: without, terms })));
        if (delta !== 0) w.charges.push({ id: w.seq++, fp: l.m, amt: delta, status: 'Pendiente', liq: null, src: 'late' });
      }
    }
    return true;
  }
  function convenio(w: World, from: number, kind: 'pct' | 'override') {
    if (w.terms.some((t) => t.createdAt > 0)) return false;
    const cur = termsAt(w.terms, from)!;
    w.terms.push({ from, pct: kind === 'pct' ? 0.1 : cur.pct, fixed: cur.fixed, override: kind === 'override' ? 120000 : null, createdAt: w.clock++ });
    return true;
  }
  const draft = (w: World, m: number) => (w.liqs[m] && EDITABLE.has(w.liqs[m].status) ? w.liqs[m] : null);
  const invalidate = (w: World, l: Liq) => {
    if (l.conf && l.conf.fp !== fpOf(w, l)) l.conf = null;
  };
  function editRent(w: World, m: number, amt: number) {
    const l = draft(w, m);
    if (!l) return false;
    Object.assign(l, { rent: amt, edited: true });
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
    const b = built(w, m);
    if (!l || !b || conforming(w, l)) return false;
    Object.assign(l, { rent: b.rent, disc: [...b.disc], mdisc: [], edited: false, isProv: b.prov, conf: null, expHash: key(b) });
    return true;
  }
  /** La casilla solo se ofrece con un provisorio corregido: salió con el provisorio y el mes está en el tramo de su definitivo. */
  const provisionalCorrection = (w: World, l: Liq) => l.isProv && !!covering(w, l.m, null);
  function confirm(w: World, m: number, box: boolean) {
    const l = draft(w, m);
    if (!l || !built(w, m) || conforming(w, l)) return false;
    if (box && !provisionalCorrection(w, l)) return false;
    l.conf = { fp: fpOf(w, l), box };
    return true;
  }
  function approve(w: World, m: number, legacy = false) {
    const l = draft(w, m);
    const b = built(w, m);
    if (!l || !b) return false;
    const isConforming = conforming(w, l);
    if (!legacy && !isConforming && !(l.conf && l.conf.fp === fpOf(w, l))) return false;
    const cover = covering(w, m, null);
    const collects = !isConforming && !!l.conf?.box && provisionalCorrection(w, l);
    const provNet = cover ? net(built(w, m, { adjs: w.adj.filter((a) => a.id !== cover.final.id) })) : net(b);
    l.status = 'Aprobada';
    // Aprobado antes del cambio: sin base guardada.
    l.approvedNet = legacy ? null : collects ? provNet : net(b);
    l.approvedAt = w.clock++;
    // Para la verdad (no lo lee la cuenta).
    l.T = {
      at: l.approvedAt,
      expectedNet: net(b),
      own: ownNet(l),
      box: !legacy && collects,
      provNet: net(built(w, m, { adjs: w.adj.filter((a) => a.finalOf === null) })),
      legacy,
    };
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
    if (!l || !['Enviada', 'Vencida'].includes(l.status)) return false;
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
    w.settlements.push({ p: m, live: true });
    return true;
  }
  /** Deshacer el saldo: si nació de anular un cargo, el cargo vuelve a pendiente. */
  function unsettle(w: World, m: number) {
    const x = live(w, m);
    if (!x) return false;
    x.live = false;
    const c = x.chargeId === undefined ? undefined : w.charges.find((y) => y.id === x.chargeId && y.status === 'Anulado');
    if (c) c.status = 'Pendiente';
    return true;
  }
  function chargeDiff(w: World, m: number) {
    const x = ledger(w, m + 1).find((d) => d.p === m);
    if (!x || x.status !== 'pending') return false;
    w.charges.push({ id: w.seq++, fp: m, amt: Number(x.amount), status: 'Pendiente', liq: null, src: 'diff' });
    return true;
  }
  function removeDiff(w: World, m: number) {
    const l = draft(w, m);
    if (!l || !l.diffs.length) return false;
    l.diffs.shift();
    return true;
  }
  function removeLate(w: World, m: number) {
    const l = draft(w, m);
    if (!l || !l.late.length) return false;
    const d = l.late.shift()!;
    Object.assign(w.charges.find((x) => x.id === d.id)!, { status: 'Pendiente', liq: null });
    return true;
  }
  /** Anular un cargo de diferencia: queda como saldo del mes (con el cargo); con un saldo vigente, 409. */
  function cancelCharge(w: World) {
    const c = w.charges.find((x) => x.status === 'Pendiente');
    if (!c || live(w, c.fp)) return false;
    c.status = 'Anulado';
    w.settlements.push({ p: c.fp, live: true, chargeId: c.id });
    return true;
  }
  function prepaid(w: World) {
    const c = w.charges.find((x) => x.status === 'Pendiente');
    if (!c) return false;
    c.status = 'CobradoAnticipado';
    return true;
  }
  /** El egreso imputa los cargos pendientes, sin renglón de liquidación. */
  function moveOut(w: World) {
    for (const c of w.charges) if (c.status === 'Pendiente') Object.assign(c, { status: 'Imputado', liq: -1 });
  }

  // ── La verdad (de la séptima revisión), aparte de la cuenta ──
  // Lo cobrado por un mes: su neto propio, las diferencias con su mes en liquidaciones vigentes y los
  // cargos con su mes pendientes, cobrados por adelantado o imputados en una vigente o en el egreso.
  function collectedFor(w: World, m: number) {
    let c = ownNet(w.liqs[m]);
    for (const o of Object.values(w.liqs)) {
      if (o.status === 'Anulada') continue;
      for (const d of o.diffs) if (d.fp === m) c += d.signed;
    }
    for (const x of w.charges) {
      if (x.fp !== m) continue;
      const imputed = x.status === 'Imputado' && (x.liq === -1 || x.liq === null || (w.liqs[x.liq] && w.liqs[x.liq].status !== 'Anulada'));
      if (x.status === 'Pendiente' || x.status === 'CobradoAnticipado' || imputed) c += x.amt;
    }
    return r2(c);
  }
  /**
   * Lo que corresponde a un mes emitido. Con un saldo vigente, lo decidió una persona. Uno aprobado
   * antes del cambio no tiene movimientos automáticos: queda en lo emitido (se revisa a mano). Si no,
   * el neto armado con las reglas de cuando se aprobó y los ajustes que le tocan (todos con
   * retroactivo; sin él, los aplicados hasta la aprobación y sus definitivos), más el desvío decidido
   * al aprobar (con la casilla, contra el provisorio).
   */
  function truth(w: World) {
    const rows = [];
    for (let m = 0; m < N; m++) {
      const l = w.liqs[m];
      if (!l || UNBILLED.has(l.status)) continue;
      const T = l.T!;
      const collected = collectedFor(w, m);
      let target: number | null;
      if (live(w, m)) target = null;
      else if (T.legacy) target = T.own;
      else {
        const terms = termsAsOf(w, T.at);
        const dev = T.box ? r2(T.own - T.provNet) : r2(T.own - T.expectedNet);
        let adjs = w.adj;
        if (!w.cfg.retro) {
          const base = w.adj.filter((a) => a.finalOf === null && a.appliedAt <= T.at);
          adjs = [...base, ...w.adj.filter((f) => f.finalOf !== null && base.some((x) => x.id === f.finalOf))];
        }
        target = r2(net(built(w, m, { adjs, terms })) + dev);
      }
      rows.push({ m, collected, target, legacy: T.legacy });
    }
    return rows;
  }

  function simulate(seed: number, runs: number) {
    const rand = rng(seed);
    const pick = <T>(a: readonly T[]) => a[Math.floor(rand() * a.length)];
    const broken: unknown[] = [];
    const emit = (w: World, m: number) => {
      const l = w.liqs[m];
      if (!l) return;
      if (EDITABLE.has(l.status) && !approve(w, m)) {
        const c = pick(['restore', 'conf', 'box', 'box'] as const);
        if (c === 'restore') restore(w, m);
        else if (!(c === 'box' && confirm(w, m, true))) confirm(w, m, false);
        approve(w, m);
      }
      if (w.liqs[m]?.status === 'Aprobada') send(w, m);
    };
    for (let run = 0; run < runs; run++) {
      const w = newWorld({ R0: 100000, pct: pick([0, 0, 0.1, 0.15]), fixed: pick([0, 0, 5000]), end: pick([12, 12, 12, 10, 6]), retro: rand() < 0.6 });
      const lateProv = rand() < 0.25;
      if (!lateProv) applyAdj(w, 2, 110000, true);
      let cursor = 0;
      // Meses anteriores al despliegue: emitidos sin base guardada, a veces editados a mano sin confirmar.
      if (rand() < 0.35) {
        const L = 2 + Math.floor(rand() * 4);
        for (let m = 0; m < L; m++) {
          if (gen(w, m)) cursor++;
          if (rand() < 0.3) editRent(w, m, pick([105000, 108000]));
          if (rand() < 0.3) addDisc(w, m, 2000);
          approve(w, m, true);
          send(w, m);
        }
      }
      const steps = 6 + Math.floor(rand() * 26);
      for (let i = 0; i < steps; i++) {
        const m = Math.floor(rand() * Math.min(cursor + 1, 12));
        const op = pick([
          'gen', 'gen', 'gen', 'correct', 'correct', 'emit', 'emit', 'emit', 'emit', 'edit', 'disc', 'restore', 'confirm', 'confirmBox',
          'approve', 'approve', 'send', 'send', 'pay', 'void', 'annul', 'del', 'settle', 'unsettle', 'chargeDiff', 'rmdiff', 'rmlate',
          'cancel', 'prepaid', 'late', 'late4', 'lateprov', 'prov2', 'convPct', 'convOverride',
        ] as const);
        if (op === 'gen' && gen(w, cursor)) cursor++;
        else if (op === 'emit') emit(w, m);
        else if (op === 'correct') correct(w, (p) => pick([r2(p.amount * 1.02), r2(p.amount * 0.97), r2(p.amount + 370.55)]));
        else if (op === 'edit') editRent(w, m, pick([112200, 105000, 110000]));
        else if (op === 'disc') addDisc(w, m, pick([3000, 1000]));
        else if (op === 'restore') restore(w, m);
        else if (op === 'confirm') confirm(w, m, false);
        else if (op === 'confirmBox') confirm(w, m, true);
        else if (op === 'approve') approve(w, m);
        else if (op === 'send') send(w, m);
        else if (op === 'pay') pay(w, m);
        else if (op === 'void') voidPay(w, m);
        else if (op === 'annul') annul(w, m);
        else if (op === 'del' && del(w, m) && m === cursor - 1) cursor--;
        else if (op === 'settle') settle(w, m);
        else if (op === 'unsettle') unsettle(w, m);
        else if (op === 'chargeDiff') chargeDiff(w, m);
        else if (op === 'rmdiff') removeDiff(w, m);
        else if (op === 'rmlate') removeLate(w, m);
        else if (op === 'cancel') cancelCharge(w);
        else if (op === 'prepaid') prepaid(w);
        else if (op === 'late') applyAdj(w, 6, 118000, false);
        else if (op === 'late4') applyAdj(w, 4, 115000, false);
        else if (op === 'lateprov' && lateProv) applyAdj(w, 2, 110000, true);
        else if (op === 'prov2') applyAdj(w, 6, 121000, true);
        else if (op === 'convPct') convenio(w, Math.max(1, m), 'pct');
        else if (op === 'convOverride') convenio(w, Math.max(1, m), 'override');
      }
      if (lateProv && !w.adj.some((a) => a.prov && a.month === 2)) applyAdj(w, 2, 110000, true);
      for (let round = 0; round < 3; round++) for (let m = 0; m < N; m++) {
        gen(w, m);
        emit(w, m);
      }
      // Sin próxima liquidación, lo pendiente se convierte en cargo y el egreso lo cobra; si el contrato
      // sigue, la próxima generación lo trae.
      const pend = ledger(w, N).filter((d) => d.status === 'pending');
      if (pend.length && w.cfg.end < N) {
        for (const d of pend) chargeDiff(w, d.p);
        moveOut(w);
        if (ledger(w, N).some((d) => d.status === 'pending')) broken.push({ seed, run, pendingAfterMoveOut: true });
      } else for (const d of pend) w.charges.push({ id: -1, fp: d.p, amt: Number(d.amount), status: 'Pendiente', liq: null, src: 'diff' });
      for (const r of truth(w)) if (r.target !== null && Math.abs(r.collected - r.target) > 0.005) broken.push({ seed, run, ...r });
    }
    return broken;
  }

  it.each([4242, 90210])('CP-2751 — semilla %d, 20.000 secuencias: 0 roturas contra la verdad aparte', (seed) => {
    const broken = simulate(seed, 20000);
    expect(broken.slice(0, 5)).toEqual([]);
    expect(broken).toHaveLength(0);
  });
});
