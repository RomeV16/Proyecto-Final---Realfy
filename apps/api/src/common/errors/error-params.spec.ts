import { BadRequestException, ConflictException, HttpStatus, HttpException } from '@nestjs/common';
import { dayParam, withDetail, withParams } from './error-params';

describe('datos variables de un error (CP-3496)', () => {
  it('agrega los datos en `params` sin perder el código ni el mensaje', () => {
    const ex = withParams(new ConflictException({ error: 'NOT_SETTLED', message: 'The month is not settled' }), {
      period: '2026-11',
      count: 2,
      missing: ['Boleto', 'DNI'],
      skipped: undefined,
    });
    expect(ex.getResponse()).toEqual({
      error: 'NOT_SETTLED',
      message: 'The month is not settled',
      params: { period: '2026-11', count: 2, missing: ['Boleto', 'DNI'] },
    });
    expect(ex.getStatus()).toBe(HttpStatus.CONFLICT);
  });

  it('el texto libre de un tercero va en `detail`, sin espacios sobrantes', () => {
    const ex = withDetail(new BadRequestException({ error: 'LESSOR_INVOICE_FAILED', message: 'x' }), '  Rechazado por ARCA: CUIT inválido \n');
    expect(ex.getResponse()).toMatchObject({ error: 'LESSOR_INVOICE_FAILED', detail: 'Rechazado por ARCA: CUIT inválido' });
  });

  it('acepta un Error y no agrega nada si no hay texto', () => {
    const conError = withDetail(new HttpException({ error: 'X_Y' }, 400), new Error('falló la fuente'));
    expect(conError.getResponse()).toMatchObject({ detail: 'falló la fuente' });
    const vacio = withDetail(new HttpException({ error: 'X_Y' }, 400), '   ');
    expect(vacio.getResponse()).toEqual({ error: 'X_Y' });
    expect(withDetail(new HttpException({ error: 'X_Y' }, 400), undefined).getResponse()).toEqual({ error: 'X_Y' });
  });

  it('una excepción con cuerpo de texto no se rompe', () => {
    const ex = new HttpException('plano', 400);
    expect(withParams(ex, { a: 1 })).toBe(ex);
    expect(ex.getResponse()).toBe('plano');
  });

  it('la fecha se manda como AAAA-MM-DD', () => {
    expect(dayParam(new Date('2026-11-30T00:00:00.000Z'))).toBe('2026-11-30');
  });
});
