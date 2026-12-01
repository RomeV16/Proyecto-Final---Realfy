import { ExportService } from './export.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { DIA_BUENOS_AIRES, NOCHE_BUENOS_AIRES, relojFijoEnCadaPrueba } from '../../common/reloj-fijo.testing';

function createMockPrismaService() {
  return {
    client: {
      property: {
        findMany: jest.fn(),
      },
      person: {
        findMany: jest.fn(),
      },
    },
  } as unknown as PrismaService;
}

function createMockTenantContext(role = 'Admin') {
  return {
    getTenantId: jest.fn().mockReturnValue('tenant-1'),
    getUserRoles: jest.fn().mockReturnValue([role]),
    getUserId: jest.fn().mockReturnValue('user-1'),
    getIpAddress: jest.fn().mockReturnValue('10.0.0.1'),
  } as unknown as TenantContextService;
}

/** Política de lectura del rol: los recursos que NO puede leer. */
function createMockReadPolicy(unreadable: string[] = []) {
  return { unreadable: jest.fn().mockResolvedValue(unreadable) };
}

/** Texto de un libro de Excel (sus hojas y celdas). */
async function workbookText(buffer: Buffer): Promise<{ sheets: string[]; text: string }> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as never);
  const parts: string[] = [];
  wb.eachSheet((sheet) => sheet.eachRow((row) => parts.push(JSON.stringify(row.values))));
  return { sheets: wb.worksheets.map((w) => w.name), text: parts.join('\n') };
}

const MOCK_PROPERTY = {
  title: 'Casa en venta',
  type: 'HOUSE',
  street: 'Av. Siempre Viva',
  number: '742',
  floor: null,
  apartment: null,
  city: 'Cordoba',
  province: 'Cordoba',
  zipCode: '5000',
  country: 'Argentina',
  area: 120,
  rooms: 4,
  bedrooms: 3,
  bathrooms: 2,
  garages: 1,
  age: 10,
  price: 150000,
  currency: 'USD',
};

const MOCK_PERSON = {
  firstName: 'Ana',
  lastName: 'Gomez',
  email: 'ana@example.com',
  phone: '3511234567',
  phone2: null,
  cuit: '20304050607',
  fiscalCondition: 'RESPONSABLE_INSCRIPTO',
  bankAccounts: [
    {
      currency: 'ARS',
      isDefault: true,
      bankName: 'Banco Nacion',
      cbu: '0110599520000001234567',
      alias: 'ana.gomez',
    },
  ],
  notes: null,
};

describe('ExportService', () => {
  let service: ExportService;
  let prisma: ReturnType<typeof createMockPrismaService>;
  let tenantContext: ReturnType<typeof createMockTenantContext>;
  let readPolicy: ReturnType<typeof createMockReadPolicy>;
  let accessLog: { record: jest.Mock; recordQuietly: jest.Mock };

  beforeEach(() => {
    prisma = createMockPrismaService();
    tenantContext = createMockTenantContext();
    readPolicy = createMockReadPolicy();
    accessLog = { record: jest.fn().mockResolvedValue(undefined), recordQuietly: jest.fn().mockResolvedValue(undefined) };
    service = new ExportService(prisma as any, tenantContext as any, readPolicy as any, accessLog as any);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('exportPropertiesCsv', () => {
    it('builds a BOM-prefixed CSV with only active properties', async () => {
      (prisma.client.property.findMany as jest.Mock).mockResolvedValue([MOCK_PROPERTY]);

      const { buffer, fileName } = await service.exportPropertiesCsv();
      const text = buffer.toString('utf-8');

      // Lo eliminado lo deja afuera la extensión (ADR-0020): la consulta no filtra a mano.
      expect((prisma.client.property.findMany as jest.Mock).mock.calls[0][0]).not.toHaveProperty('where');
      expect(text.charCodeAt(0)).toBe(0xfeff);
      expect(text).toContain('Título');
      expect(text).toContain('Casa en venta');
      expect(fileName).toMatch(/^propiedades-\d{4}-\d{2}-\d{2}\.csv$/);
    });

    it('escapes fields containing commas or quotes', async () => {
      (prisma.client.property.findMany as jest.Mock).mockResolvedValue([
        { ...MOCK_PROPERTY, title: 'Casa, con "jardin"' },
      ]);

      const { buffer } = await service.exportPropertiesCsv();
      const text = buffer.toString('utf-8');

      expect(text).toContain('"Casa, con ""jardin"""');
    });
  });

  describe('exportPropertiesExcel', () => {
    it('produces a non-empty xlsx buffer', async () => {
      (prisma.client.property.findMany as jest.Mock).mockResolvedValue([MOCK_PROPERTY]);

      const { buffer, fileName } = await service.exportPropertiesExcel();

      expect(buffer.length).toBeGreaterThan(0);
      expect(fileName).toMatch(/^propiedades-\d{4}-\d{2}-\d{2}\.xlsx$/);
    });
  });

  describe('registro de accesos de las exportaciones de personas (CP-4410)', () => {
    it('una exportación concedida escribe la fila Export con la cantidad de filas y quién la pidió', async () => {
      (prisma.client.person.findMany as jest.Mock).mockResolvedValue([MOCK_PERSON, MOCK_PERSON]);

      await service.exportPersonsCsv();
      await service.exportPersonsExcel();

      expect(accessLog.record).toHaveBeenCalledTimes(2);
      expect(accessLog.record).toHaveBeenCalledWith({
        tenantId: 'tenant-1',
        resource: 'persons.export',
        subjectId: 'rows:2',
        actor: { type: 'Staff', id: 'user-1', role: 'Admin' },
        action: 'Export',
        outcome: 'Granted',
        reason: null,
        ipAddress: '10.0.0.1',
      });
    });

    it('si la fila no se puede escribir, no se entrega el archivo', async () => {
      (prisma.client.person.findMany as jest.Mock).mockResolvedValue([MOCK_PERSON]);
      accessLog.record.mockRejectedValue(new Error('db caída'));

      await expect(service.exportPersonsCsv()).rejects.toThrow('db caída');
    });

    it('un rol sin ninguna columna legible se rechaza y queda la fila Denied por la política', async () => {
      readPolicy.unreadable.mockResolvedValue(['persons.document', 'persons.bankAccounts']);
      const onlyProtected = jest.spyOn(require('../../common/export/readable-columns'), 'readableColumns').mockImplementation(() => {
        throw new Error('sin columnas');
      });
      (prisma.client.person.findMany as jest.Mock).mockResolvedValue([MOCK_PERSON]);

      await expect(service.exportPersonsCsv()).rejects.toThrow('sin columnas');
      expect(accessLog.recordQuietly).toHaveBeenCalledWith(
        expect.objectContaining({ resource: 'persons.export', action: 'Export', outcome: 'Denied', reason: 'POLICY', subjectId: null }),
      );
      expect(accessLog.record).not.toHaveBeenCalled();
      onlyProtected.mockRestore();
    });

    it('la exportación de propiedades no escribe en el registro', async () => {
      (prisma.client.property.findMany as jest.Mock).mockResolvedValue([MOCK_PROPERTY]);
      await service.exportPropertiesCsv();
      expect(accessLog.record).not.toHaveBeenCalled();
    });
  });

  describe('exportPersonsCsv', () => {
    it('builds a CSV with the Spanish person column headers', async () => {
      (prisma.client.person.findMany as jest.Mock).mockResolvedValue([MOCK_PERSON]);

      const { buffer, fileName } = await service.exportPersonsCsv();
      const text = buffer.toString('utf-8');

      expect((prisma.client.person.findMany as jest.Mock).mock.calls[0][0]).not.toHaveProperty('where');
      expect(text).toContain('Apellido');
      expect(text).toContain('Gomez');
      expect(fileName).toMatch(/^personas-\d{4}-\d{2}-\d{2}\.csv$/);
    });
  });

  describe('exportPersonsExcel', () => {
    it('produces a non-empty xlsx buffer', async () => {
      (prisma.client.person.findMany as jest.Mock).mockResolvedValue([MOCK_PERSON]);

      const { buffer, fileName } = await service.exportPersonsExcel();

      expect(buffer.length).toBeGreaterThan(0);
      expect(fileName).toMatch(/^personas-\d{4}-\d{2}-\d{2}\.xlsx$/);
    });
  });
});

describe('ExportService: la exportación de personas respeta la política de lectura (DEF-587, CP-3248 a CP-3251)', () => {
  const withPolicy = (role: string, unreadable: string[]) => {
    const prisma = createMockPrismaService();
    (prisma.client.person.findMany as jest.Mock).mockResolvedValue([MOCK_PERSON]);
    const readPolicy = createMockReadPolicy(unreadable);
    return { service: new ExportService(prisma as any, createMockTenantContext(role) as any, readPolicy as any, { record: jest.fn(), recordQuietly: jest.fn() } as any), readPolicy };
  };

  it('CP-3248: un rol que lee todo recibe el CUIT y la cuenta, sin nota; la política se consulta con su rol', async () => {
    const { service, readPolicy } = withPolicy('Gerente', []);
    const text = (await service.exportPersonsCsv()).buffer.toString('utf-8');
    expect(text).toContain('CUIT/CUIL');
    expect(text).toContain('20304050607');
    expect(text).toContain('0110599520000001234567');
    expect(text).not.toContain('omitidas');
    expect(readPolicy.unreadable).toHaveBeenCalledWith('tenant-1', ['Gerente'], ['persons.document', 'persons.bankAccounts']);
  });

  it('CP-3249: sin lectura de documentos ni cuentas, el CSV no trae esas columnas y lo dice al pie sin valores', async () => {
    const { service } = withPolicy('Ventas', ['persons.document', 'persons.bankAccounts']);
    const text = (await service.exportPersonsCsv()).buffer.toString('utf-8');
    const [header] = text.replace('\uFEFF', '').split('\r\n');
    expect(header).toBe('Nombre,Apellido,Email,Teléfono,Teléfono 2,Condición Fiscal,Notas');
    expect(text).not.toContain('20304050607');
    expect(text).not.toContain('0110599520000001234567');
    expect(text).not.toContain('Banco Nacion');
    expect(text).not.toContain('ana.gomez');
    expect(text).toContain('Gomez');
    expect(text.endsWith('"# Realfy: Columnas omitidas por la política de lectura de tu rol: CUIT/CUIL, Banco, CBU, Alias Bancario. Pedile a un Admin el archivo completo."')).toBe(true);
  });

  it('CP-3275: el CSV con columnas omitidas se vuelve a importar sin una fila de más: el importador saltea la nota', async () => {
    const { service } = withPolicy('Ventas', ['persons.document', 'persons.bankAccounts']);
    const { CsvParserService } = await import('./csv-parser.service');
    const parsed = new CsvParserService().parse((await service.exportPersonsCsv()).buffer);
    expect(parsed.headers).toEqual(['Nombre', 'Apellido', 'Email', 'Teléfono', 'Teléfono 2', 'Condición Fiscal', 'Notas']);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0].slice(0, 2)).toEqual(['Ana', 'Gomez']);
    // Un nombre que empieza con «#» sigue siendo una fila: solo se saltea la nota de Realfy con el resto vacío.
    const own = new CsvParserService().parse(Buffer.from('Nombre,Apellido\r\n#1,Uno\r\n"# Realfy: nota",\r\n', 'utf-8'));
    expect(own.rows).toEqual([['#1', 'Uno']]);
  });

  it('CP-3250: el Excel sin lectura de cuentas no trae banco, CBU ni alias y suma la hoja Información', async () => {
    const { service } = withPolicy('Liquidaciones', ['persons.bankAccounts']);
    const { sheets, text } = await workbookText((await service.exportPersonsExcel()).buffer);
    expect(sheets).toEqual(['Personas', 'Información']);
    expect(text).toContain('20304050607');
    expect(text).not.toContain('0110599520000001234567');
    expect(text).not.toContain('Banco Nacion');
    expect(text).toContain('Omitida: CBU');
  });

  it('CP-3251: con la política de lectura sin cargar se omiten las columnas protegidas (falla cerrado)', async () => {
    const prisma = createMockPrismaService();
    (prisma.client.person.findMany as jest.Mock).mockResolvedValue([MOCK_PERSON]);
    const { ReadPolicyService } = await import('../../common/read-policy/read-policy.service');
    const broken = new ReadPolicyService({ baseClient: { tenant: { findUnique: jest.fn().mockRejectedValue(new Error('db caída')) } } } as any);
    const service = new ExportService(prisma as any, createMockTenantContext('Admin') as any, broken, { record: jest.fn(), recordQuietly: jest.fn() } as any);
    const text = (await service.exportPersonsCsv()).buffer.toString('utf-8');
    expect(text).not.toContain('20304050607');
    expect(text).toContain('Columnas omitidas');
  });
});

describe('ExportService: el día del nombre del archivo es el de Buenos Aires (DEF-561, CP-3080)', () => {
  relojFijoEnCadaPrueba(NOCHE_BUENOS_AIRES);

  it('CP-3080: a las 22:30 de Buenos Aires los cuatro nombres llevan el día 30 y no el 1 de diciembre', async () => {
    const prisma = createMockPrismaService();
    (prisma.client.property.findMany as jest.Mock).mockResolvedValue([MOCK_PROPERTY]);
    (prisma.client.person.findMany as jest.Mock).mockResolvedValue([MOCK_PERSON]);
    const service = new ExportService(prisma as any, createMockTenantContext() as any, createMockReadPolicy() as any, { record: jest.fn(), recordQuietly: jest.fn() } as any);

    expect((await service.exportPropertiesCsv()).fileName).toBe(`propiedades-${DIA_BUENOS_AIRES}.csv`);
    expect((await service.exportPropertiesExcel()).fileName).toBe(`propiedades-${DIA_BUENOS_AIRES}.xlsx`);
    expect((await service.exportPersonsCsv()).fileName).toBe(`personas-${DIA_BUENOS_AIRES}.csv`);
    expect((await service.exportPersonsExcel()).fileName).toBe(`personas-${DIA_BUENOS_AIRES}.xlsx`);
  });
});
