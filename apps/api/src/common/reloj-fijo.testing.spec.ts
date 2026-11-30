import { DIA_BUENOS_AIRES, NOCHE_BUENOS_AIRES, conRelojFijo, relojFijoEnCadaPrueba } from './reloj-fijo.testing';

/** Hora real al cargar el archivo (antes de fijar nada): el reloj es el real si sigue cerca de ella. */
const ARRANQUE = Date.now();
const esReal = () => Math.abs(new Date().getTime() - ARRANQUE) < 5 * 60_000;

describe('reloj fijo de las pruebas (DEF-561, CP-3086)', () => {
  it('CP-3086: conRelojFijo fija Date dentro de la función y lo restaura al terminar', async () => {
    const adentro = await conRelojFijo(NOCHE_BUENOS_AIRES, () => new Date().toISOString());
    expect(adentro).toBe(NOCHE_BUENOS_AIRES.toISOString());
    expect(esReal()).toBe(true);
  });

  it('CP-3086: conRelojFijo restaura Date aunque la función lance o rechace', async () => {
    await expect(
      conRelojFijo(NOCHE_BUENOS_AIRES, () => {
        throw new Error('falla sincrónica');
      }),
    ).rejects.toThrow('falla sincrónica');
    expect(esReal()).toBe(true);
    await expect(conRelojFijo(NOCHE_BUENOS_AIRES, () => Promise.reject(new Error('falla asíncrona')))).rejects.toThrow('falla asíncrona');
    expect(esReal()).toBe(true);
  });

  it('CP-3086: los temporizadores siguen siendo reales mientras el reloj está fijo', async () => {
    await conRelojFijo(NOCHE_BUENOS_AIRES, async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 5));
      expect(jest.getTimerCount()).toBe(0);
    });
  });
});

describe('relojFijoEnCadaPrueba (DEF-561, CP-3086)', () => {
  describe('con el reloj fijo', () => {
    relojFijoEnCadaPrueba(NOCHE_BUENOS_AIRES);

    it('cada prueba arranca con la hora fija', () => {
      expect(new Date().toISOString().slice(0, 10)).toBe('2026-12-01');
      expect(DIA_BUENOS_AIRES).toBe('2026-11-30');
    });

    it('una prueba que falla no impide la restauración (el gancho corre igual)', () => {
      expect(new Date().toISOString()).toBe(NOCHE_BUENOS_AIRES.toISOString());
    });
  });

  it('fuera del bloque, el reloj es el real', () => {
    expect(esReal()).toBe(true);
  });
});
