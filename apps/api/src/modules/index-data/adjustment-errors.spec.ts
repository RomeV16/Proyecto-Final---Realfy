import { IndexType } from '@realfy/shared';
import { MissingIndexDataError, RentDecreaseRequiresReviewError } from './contract-adjustment.service';

/** CP-4167: los errores del ajuste llevan los datos en `params` para que la pantalla los traduzca. */
describe('errores del ajuste con datos para traducir (CP-4167)', () => {
  it('faltan datos del índice: manda el índice, los meses y la cantidad', () => {
    const error = new MissingIndexDataError([IndexType.IPC], { from: new Date('2026-01-01'), until: new Date('2026-06-30') }, ['2026-05', '2026-06']);
    expect(error.getResponse()).toMatchObject({ error: 'MISSING_INDEX_DATA', params: { indexType: 'IPC', periods: ['2026-05', '2026-06'], count: 2 } });
  });

  it('el ajuste que baja el alquiler manda los importes, la variación y la moneda', () => {
    const error = new RentDecreaseRequiresReviewError('100000', '95000', '-5.0000', 'USD');
    expect(error.getResponse()).toMatchObject({
      error: 'RENT_DECREASE_REQUIRES_REVIEW',
      previousRent: '100000',
      params: { previousRentMoney: '100000', newRentMoney: '95000', changePct: '-5.0000', currency: 'USD' },
    });
  });
});
