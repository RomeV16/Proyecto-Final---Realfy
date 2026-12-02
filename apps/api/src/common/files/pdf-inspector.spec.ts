import { Logger } from '@nestjs/common';
import { PdfInspector } from './pdf-inspector';
import { sizeOf } from './pdf-inspector.worker';
import type { PdfStructureRules } from './pdf-structure';
import {
  ACTIVE_CASES,
  HIDDEN_OBJECT_PLACES,
  OBJECT_STREAM_MODES,
  hiddenObjectPdf,
  decodeParmsByReferencePdf,
  headerCommentPdf,
  legitimatePdfs,
  LOOSE_DELIMITER_ACTIONS,
  looseDelimiterPdf,
  manyKeysPdf,
  PDF_VARIANTS,
  classicPdf,
  objectStreamDocument,
  objectStreamPdf,
  pdfWithLinkAction,
  plainPdf,
} from './pdf-samples.testing';
import { FilesBusyError } from './semaphore';

const RULES: PdfStructureRules = { rejectEncrypted: true, rejectActive: true, allowWebLinks: true };

/** El PDF lento del revisor (N4): muchas páginas que comparten un arreglo de anotaciones. */
function slowPdf(pages: number, annots: number): Buffer {
  const objs: string[] = [];
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  const kids = Array.from({ length: pages }, (_, i) => `${20 + i} 0 R`);
  objs[2] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages} >>`;
  objs[10] = `[${'11 0 R '.repeat(annots)}]`;
  objs[11] = '<< /Type /Annot /Subtype /Link /Rect [0 0 10 10] /A << /S /URI /URI (https://example.com/) >> >>';
  for (let i = 0; i < pages; i++) objs[20 + i] = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots 10 0 R >>';
  let s = '%PDF-1.7\n';
  const offs: number[] = [];
  for (let n = 1; n < objs.length; n++) {
    if (!objs[n]) continue;
    offs[n] = s.length;
    s += `${n} 0 obj\n${objs[n]}\nendobj\n`;
  }
  const x = s.length;
  s += `xref\n0 ${objs.length}\n`;
  for (let n = 0; n < objs.length; n++) {
    s += n === 0 ? '0000000000 65535 f \n' : offs[n] !== undefined ? `${String(offs[n]).padStart(10, '0')} 00000 n \n` : '0000000000 00000 f \n';
  }
  s += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(s, 'latin1');
}

describe('CP-3409 — la opinión de pdf.js lee bien lo que devuelve cada método (N1)', () => {
  beforeAll(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterAll(() => jest.restoreAllMocks());

  it('cuenta un Map, un arreglo y un objeto: getAttachments() devuelve un Map', () => {
    expect(sizeOf(new Map([['a.txt', {}]]))).toBe(1);
    expect(sizeOf([1, 2])).toBe(2);
    expect(sizeOf({ OpenAction: ['x'] })).toBe(1);
    expect(sizeOf(null)).toBe(0);
  });

  it('un PDF válido con /Names /EmbeddedFiles se rechaza por adjuntos en las dos capas, también en la de pdf.js sola', async () => {
    const embedded = classicPdf([
      '<< /Type /Catalog /Pages 2 0 R /Names << /EmbeddedFiles << /Names [(a.exe) 4 0 R] >> >> >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>',
      '<< /Type /Filespec /F (a.exe) /UF (a.exe) /EF << /F 5 0 R >> >>',
      '<< /Length 11 >>\nstream\nMZ-fake-exe\nendstream',
    ]);
    const inspector = new PdfInspector({ poolSize: 1 });
    try {
      expect(await inspector.inspect(embedded, RULES)).toEqual({ ok: false, cause: 'attachments' });
      expect(await inspector.inspect(embedded, RULES, { readerOnly: true })).toEqual({ ok: false, cause: 'attachments' });
      expect(await inspector.inspect(plainPdf(), RULES, { readerOnly: true })).toEqual({ ok: true });
    } finally {
      await inspector.onModuleDestroy();
    }
  });
});

describe('CP-3410 — revisión en un grupo de hilos con cola acotada y tiempo máximo (N2, N4)', () => {
  let inspector: PdfInspector;

  beforeAll(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    inspector = new PdfInspector();
  });
  afterAll(async () => {
    await inspector.onModuleDestroy();
    jest.restoreAllMocks();
  });

  it('los casos de la segunda pasada del revisor se rechazan desde el hilo, en las cinco formas del flujo de objetos', async () => {
    const results: string[] = [];
    for (const [name, { objs, expected }] of Object.entries(ACTIVE_CASES)) {
      for (const mode of OBJECT_STREAM_MODES) {
        const verdict = await inspector.inspect(objectStreamDocument(objs, mode), RULES);
        if (verdict.ok || verdict.cause !== expected) results.push(`${name}/${mode}: ${JSON.stringify(verdict)}`);
      }
    }
    expect(results).toEqual([]);
  }, 120000);

  it('las evasiones de la primera pasada y un enlace a un programa también; un PDF común y un enlace web pasan', async () => {
    for (const variant of PDF_VARIANTS) expect(await inspector.inspect(objectStreamPdf(variant), RULES)).toEqual({ ok: false, cause: 'actions' });
    expect(await inspector.inspect(pdfWithLinkAction('<< /S /Launch /F (cmd.exe) >>'), RULES)).toEqual({ ok: false, cause: 'actions' });
    expect(await inspector.inspect(plainPdf(), RULES)).toEqual({ ok: true });
    expect(await inspector.inspect(pdfWithLinkAction('<< /S /URI /URI (https://example.com/) >>'), RULES)).toEqual({ ok: true });
  });

  it('CP-3974 — un enlace mailto: solo pasa en un propósito que lo admite (las boletas), por el hilo completo (estructura y pdf.js)', async () => {
    const MAIL = { ...RULES, allowMailto: true };
    const link = (uri: string) => pdfWithLinkAction(`<< /S /URI /URI (${uri}) >>`);
    expect(await inspector.inspect(link('mailto:atencion@proveedor.example'), MAIL)).toEqual({ ok: true });
    expect(await inspector.inspect(link('mailto:atencion@proveedor.example?subject=Consulta&body=Hola'), MAIL)).toEqual({ ok: true });
    expect(await inspector.inspect(link('mailto:atencion@proveedor.example'), RULES)).toEqual({ ok: false, cause: 'actions' });
    expect(await inspector.inspect(link('mailto:atencion@proveedor.example?attach=/etc/passwd'), MAIL)).toEqual({ ok: false, cause: 'actions' });
    expect(await inspector.inspect(link('file:///C:/Windows/calc.exe'), MAIL)).toEqual({ ok: false, cause: 'actions' });
  });

  it('CP-3419 — un catálogo con Launch escondido donde el analizador no lee: pdf.js solo lo deja pasar; con la estructura, no', async () => {
    // pdf.js carga el catálogo escondido (lo muestra la variante con JavaScript) pero no expone el Launch.
    expect(await inspector.inspect(hiddenObjectPdf('stream-repair'), RULES, { readerOnly: true })).toEqual({ ok: true });
    for (const place of HIDDEN_OBJECT_PLACES) {
      expect([place, await inspector.inspect(hiddenObjectPdf(place), RULES)]).toEqual([place, { ok: false, cause: 'unverifiable' }]);
    }
    const withScript = Buffer.from(hiddenObjectPdf('stream-repair').toString('latin1').replace('/S /Lau#6Ech /F (calc.exe)', '/S /Java#53cript /J#53 (x)'), 'latin1');
    expect(await inspector.inspect(withScript, RULES, { readerOnly: true })).toEqual({ ok: false, cause: 'actions' });
    // Lo mismo con un objeto de un flujo de objetos cuya posición apunta dentro de un texto de otro objeto.
    const pages = [
      [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
      [3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>'],
    ] as Array<[number, string]>;
    const inner = (action: string) =>
      objectStreamDocument([[5, `(<< /Type /Catalog /Pages 2 0 R /OpenAction ${action} >> 0 0)`], ...pages], 'flate', { num: 1, marker: '<< /Type /Catalog' });
    expect(await inspector.inspect(inner('<< /S /Java#53cript /J#53 (x) >>'), RULES, { readerOnly: true })).toEqual({ ok: false, cause: 'actions' });
    expect(await inspector.inspect(inner('<< /S /Lau#6Ech /F (calc.exe) >>'), RULES, { readerOnly: true })).toEqual({ ok: true });
    expect(await inspector.inspect(inner('<< /S /Lau#6Ech /F (calc.exe) >>'), RULES)).toEqual({ ok: false, cause: 'unverifiable' });
  });

  it('el PDF lento del revisor (páginas que comparten 1000 enlaces) se corta por el tope de anotaciones, no por el tiempo máximo', async () => {
    expect(await inspector.inspect(slowPdf(150, 1000), RULES, { withDetail: true })).toEqual({ ok: false, cause: 'unverifiable', detail: 'demasiadas anotaciones' });
  });

  it('CP-3429 — la comparación con pdf.js mira también los diccionarios anidados de las acciones (U1)', async () => {
    // Con la lectura vieja simulada (los símbolos sueltos se saltean), la estructura no ve el Launch; pdf.js sí, y la
    // forma anidada del /OpenAction o del /A del marcador no coincide.
    // En el marcador, un SubmitForm: pdf.js no lo informa en getOutline(), así que solo la comparación lo ve.
    for (const [place, action] of [
      ['openaction', LOOSE_DELIMITER_ACTIONS.brace],
      ['outline', LOOSE_DELIMITER_ACTIONS.submit],
    ] as const) {
      const verdict = await inspector.inspect(looseDelimiterPdf(action, place), RULES, { simulate: 'loose-delimiters', withDetail: true });
      expect([place, verdict]).toEqual([place, { ok: false, cause: 'unverifiable', detail: expect.stringMatching(/^pdf\.js leyó el objeto \d+ con otra forma/) }]);
    }
  });

  it('CP-3430 — la opinión de pdf.js revisa los marcadores (U2)', async () => {
    // Solo pdf.js: el Launch de la llave en un marcador sale en getOutline() como unsafeUrl.
    expect(await inspector.inspect(looseDelimiterPdf(LOOSE_DELIMITER_ACTIONS.brace, 'outline'), RULES, { readerOnly: true, withDetail: true })).toEqual({
      ok: false,
      cause: 'actions',
      detail: 'marcador con un enlace que no es web',
    });
    expect(await inspector.inspect(looseDelimiterPdf('<< /S /Named /N /NextPage >>', 'outline'), RULES, { readerOnly: true, withDetail: true })).toEqual({
      ok: false,
      cause: 'actions',
      detail: 'marcador con una acción',
    });
    expect(await inspector.inspect(looseDelimiterPdf('<< /S /GoTo /D [3 0 R /Fit] >>', 'outline'), RULES, { readerOnly: true })).toEqual({ ok: true });
  });

  it('CP-3431 — el PDF de miles de diccionarios no se puede verificar sin reiniciar el hilo (U3)', async () => {
    expect(await inspector.inspect(manyKeysPdf(99_000), RULES, { withDetail: true })).toEqual({ ok: false, cause: 'unverifiable', detail: 'demasiadas claves' });
    expect(await inspector.inspect(plainPdf(), RULES)).toEqual({ ok: true });
  });

  it('el tope de páginas es 200 (lo más lento legítimo medido: 150 páginas de texto en 1,3 s, con 5 s de tiempo máximo)', async () => {
    expect(await inspector.inspect(slowPdf(200, 1), RULES)).toEqual({ ok: true });
    expect(await inspector.inspect(slowPdf(201, 1), RULES)).toEqual({ ok: false, cause: 'unverifiable' });
  });

  it('con el tiempo máximo vencido, el hilo se termina, el PDF no se puede verificar y la siguiente revisión anda', async () => {
    const hurried = new PdfInspector({ timeoutMs: 1 });
    try {
      expect(await hurried.inspect(plainPdf(), RULES)).toEqual({ ok: false, cause: 'unverifiable' });
    } finally {
      await hurried.onModuleDestroy();
    }
    expect(await inspector.inspect(plainPdf(), RULES)).toEqual({ ok: true });
  });

  it('CP-4005 — el apagado con una revisión esperando en la cola es pasajero (reintentable)', async () => {
    const small = new PdfInspector({ poolSize: 1, maxQueue: 2, waitTimeoutMs: 5000 });
    const slow = slowPdf(300, 1000);
    const running = small.inspect(slow, RULES);
    const waiting = small.inspect(plainPdf(), RULES);
    await small.onModuleDestroy();
    expect(await waiting).toEqual({ ok: false, cause: 'unverifiable', transient: true });
    void running;
  });

  it('con la cola llena o la espera vencida responde FilesBusyError (503 reintentable)', async () => {
    const small = new PdfInspector({ poolSize: 1, maxQueue: 1, waitTimeoutMs: 50 });
    try {
      const slow = slowPdf(300, 1000);
      const first = small.inspect(slow, RULES);
      const second = small.inspect(slow, RULES);
      await expect(small.inspect(plainPdf(), RULES)).rejects.toBeInstanceOf(FilesBusyError);
      await expect(second).rejects.toBeInstanceOf(FilesBusyError);
      expect(await first).toEqual({ ok: false, cause: 'unverifiable' });
    } finally {
      await small.onModuleDestroy();
    }
  });

  it('la comprobación de disponibilidad dice si el hilo arranca: lista con el trabajador, no disponible sin él', async () => {
    expect(await inspector.check()).toBe('ready');
    const missing = new PdfInspector({ workerFile: '/no/existe/pdf-inspector.worker.js' });
    try {
      expect(await missing.check()).toBe('unavailable');
      await expect(missing.inspect(plainPdf(), RULES)).resolves.toEqual({ ok: false, cause: 'unverifiable', transient: true });
    } finally {
      await missing.onModuleDestroy();
    }
  });

  it('CP-3425 — la comparación con pdf.js en el hilo detecta por sí sola T1 y T2 (con la lectura vieja simulada) y lo legítimo pasa', async () => {
    // Un enlace con una acción Named escondido como en T1 y en T2: con la lectura vieja simulada, la estructura no lo ve y
    // pdf.js no informa Named; solo la comparación ve que pdf.js leyó el objeto 5 de otra forma.
    const t1 = headerCommentPdf('namedLink', 'annots');
    // (Con filas de 9 bytes la lectura vieja no tropieza con otra regla: así se mide solo la comparación.)
    const t2 = decodeParmsByReferencePdf('namedLink', 'annots', 9);
    expect(await inspector.inspect(t1, RULES, { simulate: 'header-regex', withDetail: true })).toEqual({
      ok: false,
      cause: 'unverifiable',
      detail: expect.stringMatching(/^pdf\.js leyó el objeto [45] /),
    });
    expect(await inspector.inspect(t2, RULES, { simulate: 'decode-parms-ignored', withDetail: true })).toEqual({
      ok: false,
      cause: 'unverifiable',
      detail: expect.stringMatching(/^pdf\.js leyó el objeto [45] /),
    });
    // Sin la simulación, la estructura los lee bien y rechaza la acción.
    expect(await inspector.inspect(t1, RULES)).toEqual({ ok: false, cause: expect.stringMatching(/actions|unverifiable/) });
    expect(await inspector.inspect(t2, RULES)).toEqual({ ok: false, cause: 'actions' });
    // Los casos del revisor, simulados, tampoco pasan.
    for (const payload of ['js', 'launch'] as const) {
      for (const trigger of ['openaction', 'link'] as const) {
        expect(await inspector.inspect(headerCommentPdf(payload, trigger), RULES, { simulate: 'header-regex' })).toMatchObject({ ok: false });
        expect(await inspector.inspect(decodeParmsByReferencePdf(payload, trigger), RULES, { simulate: 'decode-parms-ignored' })).toMatchObject({ ok: false });
      }
    }
    const wrong: string[] = [];
    for (const [name, pdf] of await legitimatePdfs()) {
      const verdict = await inspector.inspect(pdf, RULES, { withDetail: true });
      if (!verdict.ok) wrong.push(`${name}: ${JSON.stringify(verdict)}`);
    }
    expect(wrong).toEqual([]);
  }, 120000);

  it('CP-3426 — una inmobiliaria no ocupa los dos hilos a la vez ni más de la mitad de la cola (T5)', async () => {
    const pool = new PdfInspector({ poolSize: 2, maxQueue: 4, waitTimeoutMs: 5000 });
    try {
      await pool.check();
      const slow = slowPdf(150, 1000);
      const a = [0, 1, 2].map(() => pool.inspect(slow, RULES, { tenant: 'a' }));
      // De «a» corre una y esperan dos (la mitad de la cola); la cuarta recibe 503.
      expect(pool.runningFor('a')).toBe(1);
      expect(pool.queuedFor('a')).toBe(2);
      await expect(pool.inspect(slow, RULES, { tenant: 'a' })).rejects.toBeInstanceOf(FilesBusyError);
      // Otra inmobiliaria usa el segundo hilo enseguida.
      const b = pool.inspect(plainPdf(), RULES, { tenant: 'b' });
      expect(pool.runningFor('b')).toBe(1);
      expect(await b).toEqual({ ok: true });
      for (const verdict of await Promise.all(a)) expect(verdict).toEqual({ ok: false, cause: 'unverifiable' });
    } finally {
      await pool.onModuleDestroy();
    }
  }, 60000);

  it('CP-3427 — en producción no se arranca el trabajador desde el fuente: sin el compilado, no está disponible', async () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    const production = new PdfInspector();
    try {
      expect(await production.check()).toBe('unavailable');
    } finally {
      process.env.NODE_ENV = previous;
      await production.onModuleDestroy();
    }
  });

  it('no bloquea el hilo principal: el análisis corre en el hilo de revisión, no en el del pedido', async () => {
    const structure = jest.requireActual<typeof import('./pdf-structure')>('./pdf-structure');
    const spy = jest.spyOn(structure, 'analyzePdfStructure');
    try {
      expect(await inspector.inspect(objectStreamPdf('notype'), RULES)).toEqual({ ok: false, cause: 'actions' });
      expect(await inspector.inspect(plainPdf(), RULES)).toEqual({ ok: true });
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

});
