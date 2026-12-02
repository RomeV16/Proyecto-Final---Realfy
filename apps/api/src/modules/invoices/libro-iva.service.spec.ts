import { Test } from '@nestjs/testing';
import ExcelJS from 'exceljs';
import { BadRequestException, ConflictException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { periodKey, todayInAR } from '@realfy/shared';
import { LibroIvaService } from './libro-iva.service';
import { libroIvaFileName, libroIvaRange, libroIvaScreenPath } from './libro-iva.paths';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { AuditService } from '../../common/audit/audit.service';
import { S3Service } from '../../common/media/s3.service';
import { FileService } from '../../common/files/file.service';

const PERIOD = periodKey(todayInAR());
const ISSUER_A = { cuit: '30-00000003-1', businessName: 'Emisor A' };
const ISSUER_B = { cuit: '30-00000005-8', businessName: 'Emisor B (locador)' };

const voucher = (overrides: Record<string, unknown> = {}) => ({
  id: 'c-1',
  issuerId: 'iss-a',
  cbteTipo: 1,
  puntoDeVenta: 1,
  numero: 1,
  docTipo: 80,
  docNro: '30000000015',
  receptorName: 'Cliente SA',
  impTotal: '1210.00',
  impNeto: '1000.00',
  impIva: '210.00',
  impTotConc: '0.00',
  impOpEx: '0.00',
  impTrib: '0.00',
  monId: 'PES',
  monCotiz: '1',
  cae: '12345678901234',
  cbteFch: new Date('2026-10-15T00:00:00Z'),
  emittedAt: new Date('2026-10-15T15:00:00Z'),
  ivaArray: [{ Id: 5, BaseImp: 1000, Importe: 210 }],
  issuer: ISSUER_A,
  ...overrides,
});

const ROW = {
  id: 'l-1',
  tenantId: 'tenant-1',
  issuerId: 'iss-a',
  issuer: ISSUER_A,
  period: PERIOD,
  environment: 'produccion',
  version: 2,
  rowCount: 3,
  s3Key: 'fiscal/t/libro.xlsx',
  fileUrl: '',
  fileId: null,
  presentedAt: null,
  generatedAt: new Date('2026-11-01'),
};

async function build(options: { vouchers?: any[]; latest?: any; found?: any; distinct?: any[] } = {}) {
  const uploads: Array<{ key: string; buffer: Buffer; purpose: string; ownerId: string }> = [];
  const libroIvaExport = {
    findMany: jest.fn().mockResolvedValue([ROW]),
    findFirst: jest.fn().mockImplementation(async (args: any) => {
      if (args?.orderBy?.version) return options.latest === undefined ? null : options.latest;
      return options.found === undefined ? ROW : options.found;
    }),
    create: jest.fn().mockImplementation(async ({ data }: any) => ({ id: `new-${data.version}`, ...data, issuer: data.issuerId === 'iss-b' ? ISSUER_B : ISSUER_A, presentedAt: null })),
    update: jest.fn().mockImplementation(async ({ data }: any) => ({ ...ROW, ...data })),
  };
  const comprobante = {
    findMany: jest.fn().mockImplementation(async (args: any) =>
      args.distinct ? options.distinct ?? [{ issuerId: 'iss-a' }] : (options.vouchers ?? [voucher()]).filter((v) => !args.where.issuerId || v.issuerId === args.where.issuerId),
    ),
  };
  const prisma = { client: { libroIvaExport, comprobante } };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const s3 = { getObject: jest.fn().mockResolvedValue(Buffer.from('xlsx')), upload: jest.fn() };
  const files = {
    store: jest.fn().mockImplementation(async (input: any) => {
      uploads.push({ key: input.originalName, buffer: input.content, purpose: input.purpose, ownerId: input.ownerId });
      return { id: `file-${uploads.length}`, thumbnailId: null };
    }),
    remove: jest.fn().mockResolvedValue(undefined),
  };
  const module = await Test.createTestingModule({
    providers: [
      LibroIvaService,
      { provide: PrismaService, useValue: prisma },
      { provide: TenantContextService, useValue: { getTenantId: () => 'tenant-1', getUserId: () => 'user-1' } },
      { provide: AuditService, useValue: audit },
      { provide: S3Service, useValue: s3 },
      { provide: FileService, useValue: files },
    ],
  }).compile();
  return { service: module.get(LibroIvaService), libroIvaExport, comprobante, audit, s3, files, uploads };
}

async function sheetOf(buffer: Buffer) {
  const workbook = new ExcelJS.Workbook();
  await (workbook.xlsx.load as any)(buffer);
  const sheet = workbook.worksheets[0];
  const header: string[] = [];
  sheet.getRow(1).eachCell((c) => header.push(String(c.value)));
  const value = (row: number, name: string) => sheet.getRow(row).getCell(header.indexOf(name) + 1).value;
  return { sheet, header, value };
}

describe('CP-1935: LibroIvaService', () => {
  const previousMock = process.env['ARCA_MOCK'];
  afterEach(() => {
    if (previousMock === undefined) delete process.env['ARCA_MOCK'];
    else process.env['ARCA_MOCK'] = previousMock;
  });

  it('lista los libros con su emisor, versión y estado, sin el enlace ni la clave del almacenamiento', async () => {
    const { service } = await build();
    const [item] = await service.list();
    expect(item).toEqual({
      id: 'l-1',
      period: PERIOD,
      issuerId: 'iss-a',
      issuerName: 'Emisor A',
      issuerCuit: '30-00000003-1',
      environment: 'produccion',
      version: 2,
      rowCount: 3,
      generatedAt: ROW.generatedAt,
      presentedAt: null,
      legacy: false,
      fileName: `libro-iva-ventas-${PERIOD}-30000000031-v2.xlsx`,
      fileId: null,
    });
    expect(item).not.toHaveProperty('s3Key');
    expect(item).not.toHaveProperty('fileUrl');
  });

  it('el nombre del archivo es fijo y no sale de texto escrito por una persona', () => {
    expect(libroIvaFileName('2026-10', '30-00000003-1', 3, 'produccion')).toBe('libro-iva-ventas-2026-10-30000000031-v3.xlsx');
    expect(libroIvaFileName('2026-10', null, 1, 'homologacion')).toBe('libro-iva-ventas-2026-10-v1-prueba.xlsx');
    expect(libroIvaFileName('2026-10', '../../etc', 1, 'produccion')).toBe('libro-iva-ventas-2026-10-v1.xlsx');
  });

  it.each(['2026-13', '2026-1', '26-10', '2026-10-01', '../../etc', ''])('rechaza el período %p', async (period) => {
    const { service } = await build();
    await expect(service.generate({ period })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('no genera un mes que todavía no empezó', async () => {
    const { service, files } = await build();
    await expect(service.generate({ period: '2099-01' })).rejects.toMatchObject({ response: { error: 'PERIOD_IN_FUTURE' } });
    expect(files.store).not.toHaveBeenCalled();
  });

  it('un mes sin comprobantes es un 422 y no deja registro', async () => {
    const { service, audit } = await build({ distinct: [] });
    await expect(service.generate({ period: PERIOD })).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('un libro que no existe es un 404 y no lee el almacenamiento', async () => {
    const { service, s3 } = await build({ found: null });
    await expect(service.locate('nope')).rejects.toBeInstanceOf(NotFoundException);
    expect(s3.getObject).not.toHaveBeenCalled();
  });

  it('CP-3965: un libro guardado en el almacén cifrado se ubica por su fileId y no se lee del almacenamiento', async () => {
    const { service, s3 } = await build({ found: { ...ROW, s3Key: null, fileUrl: null, fileId: 'file-9' } });
    const located = await service.locate('l-1');
    expect(located).toMatchObject({ fileId: 'file-9', fileName: `libro-iva-ventas-${PERIOD}-30000000031-v2.xlsx` });
    expect(s3.getObject).not.toHaveBeenCalled();
  });

  it('un libro sin archivo cifrado ni clave anterior es un 404', async () => {
    const { service } = await build({ found: { ...ROW, s3Key: null, fileUrl: null, fileId: null } });
    await expect(service.locate('l-1')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('CP-3966: un libro anterior al almacén se lee de su clave y la descarga deja registrado quién lo bajó', async () => {
    const { service, s3, audit } = await build();
    const { row, fileId, fileName } = await service.locate('l-1');
    expect(fileId).toBeNull();
    expect(fileName).toBe(`libro-iva-ventas-${PERIOD}-30000000031-v2.xlsx`);
    expect((await service.readLegacy(row)).toString()).toBe('xlsx');
    expect(s3.getObject).toHaveBeenCalledWith('fiscal/t/libro.xlsx');
    await service.recordDownload(row);
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ entity: 'LibroIvaExport', entityId: 'l-1', metadata: expect.objectContaining({ operation: 'libro-iva-download', period: PERIOD }) }),
    );
  });

  it('CP-1944: la pantalla del aviso y el período usan el día calendario', () => {
    expect(libroIvaScreenPath('2026-10')).toBe('/configuracion/fiscal?tab=libroIva&period=2026-10');
    const { from, to } = libroIvaRange('2026-10');
    expect(from.toISOString()).toBe('2026-10-01T00:00:00.000Z');
    expect(to.toISOString()).toBe('2026-10-31T00:00:00.000Z');
    expect(libroIvaRange('2026-12').to.toISOString()).toBe('2026-12-31T00:00:00.000Z');
  });
});

describe('CP-1966: Libro IVA: un libro por emisor, con el receptor', () => {
  it('genera un libro por emisor y lo que se facturó por cuenta de un locador no entra al de la inmobiliaria', async () => {
    const { service, uploads } = await build({
      distinct: [{ issuerId: 'iss-a' }, { issuerId: 'iss-b' }],
      vouchers: [voucher(), voucher({ id: 'c-2', issuerId: 'iss-b', numero: 7, issuer: ISSUER_B, receptorName: 'Inquilino Locatario' })],
    });
    const created = await service.generate({ period: PERIOD, environment: 'produccion' });
    expect(created.map((c) => c.issuerId)).toEqual(['iss-a', 'iss-b']);
    expect(uploads).toHaveLength(2);

    const bookA = await sheetOf(uploads[0].buffer);
    expect(bookA.sheet.rowCount).toBe(3); // encabezado, un comprobante, total
    expect(bookA.value(2, 'Número')).toBe(1);
    const bookB = await sheetOf(uploads[1].buffer);
    expect(bookB.value(2, 'Número')).toBe(7);
  });

  it('la columna de razón social es la del receptor (a quién se le vendió), no la del emisor', async () => {
    const { service, uploads } = await build();
    await service.generate({ period: PERIOD, environment: 'produccion' });
    const { value } = await sheetOf(uploads[0].buffer);
    expect(value(2, 'Razón Social')).toBe('Cliente SA');
    expect(value(2, 'Doc. Nro.')).toBe('30000000015');
  });

  it('el libro del período solo incluye el ambiente pedido: producción por defecto', async () => {
    const { service, comprobante } = await build();
    await service.generate({ period: PERIOD });
    const where = comprobante.findMany.mock.calls[0][0].where;
    expect(where.environment).toBe('produccion');
    expect(where.status).toBe('Emitido');
    expect(where.cbteFch.gte.toISOString()).toBe(`${PERIOD}-01T00:00:00.000Z`);
  });

  it('en un servidor simulado genera el libro simulado con la leyenda de prueba', async () => {
    process.env['ARCA_MOCK'] = '1';
    const { service, comprobante, uploads } = await build();
    const [item] = await service.generate({ period: PERIOD });
    expect(comprobante.findMany.mock.calls[0][0].where.environment).toBe('simulado');
    expect(item.fileName).toMatch(/-prueba\.xlsx$/);
    const { sheet } = await sheetOf(uploads[0].buffer);
    expect(sheet.name).toContain('PRUEBA');
    const last = sheet.getRow(sheet.rowCount).getCell(1).value;
    expect(String(last)).toContain('DOCUMENTO DE PRUEBA');
  });
});

describe('CP-1967: Libro IVA: pesos, notas de crédito y fecha', () => {
  it('convierte a pesos con la cotización del comprobante y las columnas dicen la moneda y la cotización', async () => {
    const { service, uploads } = await build({
      vouchers: [voucher({ monId: 'DOL', monCotiz: '1000.5', impTotal: '121.00', impNeto: '100.00', impIva: '21.00', ivaArray: [{ Id: 5, BaseImp: 100, Importe: 21 }] })],
    });
    await service.generate({ period: PERIOD, environment: 'produccion' });
    const { value } = await sheetOf(uploads[0].buffer);
    expect(value(2, 'Moneda')).toBe('DOL');
    expect(value(2, 'Cotización')).toBe(1000.5);
    expect(value(2, 'Imp. Total ($)')).toBe(121060.5);
    expect(value(2, 'Imp. Neto ($)')).toBe(100050);
    expect(value(2, 'IVA ($)')).toBe(21010.5);
  });

  it('las notas de crédito restan y el total las descuenta', async () => {
    const { service, uploads } = await build({
      vouchers: [voucher(), voucher({ id: 'c-2', cbteTipo: 3, numero: 2, impTotal: '121.00', impNeto: '100.00', impIva: '21.00' })],
    });
    await service.generate({ period: PERIOD, environment: 'produccion' });
    const { value, sheet } = await sheetOf(uploads[0].buffer);
    expect(value(2, 'Imp. Total ($)')).toBe(1210);
    expect(value(3, 'Imp. Total ($)')).toBe(-121);
    expect(sheet.getRow(4).getCell(1).value).toBe('TOTAL');
    expect(value(4, 'Imp. Total ($)')).toBe(1089);
    expect(value(4, 'IVA ($)')).toBe(189);
  });

  it('el no gravado y el exento salen de sus importes', async () => {
    const { service, uploads } = await build({ vouchers: [voucher({ impTotConc: '40.00', impOpEx: '10.00' })] });
    await service.generate({ period: PERIOD, environment: 'produccion' });
    const { value } = await sheetOf(uploads[0].buffer);
    expect(value(2, 'Imp. No Gravado ($)')).toBe(40);
    expect(value(2, 'Imp. Exento ($)')).toBe(10);
  });

  it('la fecha es la del comprobante informada a ARCA y no la de emisión', async () => {
    const { service, uploads } = await build({
      vouchers: [voucher({ cbteFch: new Date('2026-10-31T00:00:00Z'), emittedAt: new Date('2026-11-01T01:30:00Z') })],
    });
    await service.generate({ period: PERIOD, environment: 'produccion' });
    const { value } = await sheetOf(uploads[0].buffer);
    expect(value(2, 'Fecha')).toBe('31/10/2026');
  });

  it('con varias alícuotas la columna dice "Varias"', async () => {
    const { service, uploads } = await build({
      vouchers: [voucher({ ivaArray: [{ Id: 5, BaseImp: 500, Importe: 105 }, { Id: 4, BaseImp: 500, Importe: 52.5 }] })],
    });
    await service.generate({ period: PERIOD, environment: 'produccion' });
    const { value } = await sheetOf(uploads[0].buffer);
    expect(value(2, 'Alíc. IVA')).toBe('Varias');
  });
});

describe('CP-1968: Libro IVA: versiones y libro presentado', () => {
  it('cada generación guarda una versión nueva con su propio archivo; el anterior se conserva', async () => {
    const { service, libroIvaExport, uploads, audit } = await build({ latest: { ...ROW, version: 2, presentedAt: null } });
    const [item] = await service.generate({ period: PERIOD, environment: 'produccion' });
    expect(item.version).toBe(3);
    expect(uploads[0]).toMatchObject({ key: libroIvaFileName(PERIOD, '30-00000003-1', 3, 'produccion'), purpose: 'LibroIva', ownerId: 'tenant-1' });
    const created = libroIvaExport.create.mock.calls[0][0].data;
    expect(created).toMatchObject({ version: 3, fileId: 'file-1' });
    // Ni clave ni dirección del almacenamiento: el libro nuevo solo apunta al archivo cifrado.
    expect(created).not.toHaveProperty('s3Key');
    expect(created).not.toHaveProperty('fileUrl');
    expect(libroIvaExport.update).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'CREATE', metadata: { operation: 'libro-iva-regenerate' } }),
    );
  });

  it('la primera generación es la versión 1', async () => {
    const { service, audit } = await build({ latest: null });
    const [item] = await service.generate({ period: PERIOD, environment: 'produccion' });
    expect(item.version).toBe(1);
    expect(audit.record).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ metadata: { operation: 'libro-iva-generate' } }));
  });

  it('un libro presentado no se regenera a mano sin confirmar', async () => {
    const { service, uploads } = await build({ latest: { ...ROW, presentedAt: new Date('2026-11-05') } });
    await expect(service.generate({ period: PERIOD, environment: 'produccion' })).rejects.toBeInstanceOf(ConflictException);
    await expect(service.generate({ period: PERIOD, environment: 'produccion' })).rejects.toMatchObject({ response: { error: 'LIBRO_IVA_PRESENTED' } });
    expect(uploads).toHaveLength(0);
  });

  it('con la confirmación genera una versión nueva y lo deja en la auditoría', async () => {
    const { service, audit } = await build({ latest: { ...ROW, presentedAt: new Date('2026-11-05') } });
    const [item] = await service.generate({ period: PERIOD, environment: 'produccion', confirmPresented: true });
    expect(item.version).toBe(3);
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ metadata: { operation: 'libro-iva-regenerate-presented' } }),
    );
  });

  it('el proceso automático saltea el libro presentado', async () => {
    const { service, uploads } = await build({ latest: { ...ROW, presentedAt: new Date('2026-11-05') } });
    const created = await service.generateForPeriod('tenant-1', PERIOD, { environment: 'produccion', skipPresented: true });
    expect(created).toEqual([]);
    expect(uploads).toHaveLength(0);
  });

  it('presentar marca el libro con quién y cuándo y lo audita', async () => {
    const { service, libroIvaExport, audit } = await build();
    const item = await service.present('l-1');
    expect(libroIvaExport.update.mock.calls[0][0].data).toMatchObject({ presentedById: 'user-1' });
    expect(item.presentedAt).toBeInstanceOf(Date);
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'UPDATE', metadata: expect.objectContaining({ operation: 'libro-iva-present' }) }),
    );
  });
});

describe('CP-2351: Libro IVA: redondeo por fila y generaciones simultáneas', () => {
  it('en dólares las columnas de cada fila suman su total al centavo', async () => {
    const { service, uploads } = await build({
      vouchers: [
        voucher({ monId: 'DOL', monCotiz: '1033.333333', impTotal: '12.35', impNeto: '10.21', impIva: '2.14', ivaArray: [{ Id: 5, BaseImp: 10.21, Importe: 2.14 }] }),
      ],
    });
    await service.generate({ period: PERIOD, environment: 'produccion' });
    const { value } = await sheetOf(uploads[0].buffer);
    const total = Number(value(2, 'Imp. Total ($)'));
    const parts = ['Imp. No Gravado ($)', 'Imp. Exento ($)', 'Imp. Neto ($)', 'IVA ($)', 'Imp. Trib. ($)'].reduce((acc, name) => acc + Number(value(2, name)), 0);
    expect(Math.round(parts * 100)).toBe(Math.round(total * 100));
  });

  it('dos generaciones simultáneas del mismo libro no chocan: la que pierde la versión toma la siguiente', async () => {
    const { service, libroIvaExport, uploads, files } = await build({ latest: null });
    libroIvaExport.create.mockRejectedValueOnce(Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }));
    libroIvaExport.findFirst.mockImplementationOnce(async () => null);
    libroIvaExport.findFirst.mockImplementation(async (args: any) => (args?.orderBy?.version ? { ...ROW, version: 1 } : ROW));
    const [item] = await service.generate({ period: PERIOD, environment: 'produccion' });
    expect(item.version).toBe(2);
    // Cada versión tiene su propio archivo: no se pisan.
    expect(uploads.map((u) => u.key)).toEqual([
      libroIvaFileName(PERIOD, '30-00000003-1', 1, 'produccion'),
      libroIvaFileName(PERIOD, '30-00000003-1', 2, 'produccion'),
    ]);
    // El archivo de la versión que perdió la carrera se elimina: no queda un archivo sin libro.
    expect(files.remove).toHaveBeenCalledWith('file-1');
  });

  it('un comprobante externo se marca en la razón social del libro', async () => {
    const { service, uploads } = await build({ vouchers: [voucher({ origin: 'externo', receptorName: null })] });
    await service.generate({ period: PERIOD, environment: 'produccion' });
    const { value } = await sheetOf(uploads[0].buffer);
    expect(value(2, 'Razón Social')).toBe('(externo) Sin dato');
  });
});
