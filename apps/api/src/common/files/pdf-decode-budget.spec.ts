import { assertDecodedWithinBudget, DecodedBudgetExceededError, MAX_DECODED_PDF_BYTES } from './pdf-decode-budget';
import { decompressionBombPdf, plainPdf } from './pdf-samples.testing';

const MB = 1024 * 1024;

describe('tope de bytes descomprimidos de un PDF (H1)', () => {
  it('CP-3995 un PDF de unos KB que se descomprime a más del tope se rechaza', async () => {
    const bomb = await decompressionBombPdf(MAX_DECODED_PDF_BYTES + MB);
    expect(bomb.length).toBeLessThan(1024 * 1024);
    await expect(assertDecodedWithinBudget(bomb)).rejects.toBeInstanceOf(DecodedBudgetExceededError);
  }, 60_000);

  it('CP-3996 corta antes de descomprimir todo: la memoria no crece con lo que expande el archivo', async () => {
    const bomb = await decompressionBombPdf(768 * MB);
    const before = process.memoryUsage();
    await expect(assertDecodedWithinBudget(bomb, 16 * MB)).rejects.toBeInstanceOf(DecodedBudgetExceededError);
    const after = process.memoryUsage();
    // Descomprimir los 768 MB sumaría cientos de MB; cortado a los 16 MB no pasa de un puñado de pedazos.
    expect(after.arrayBuffers - before.arrayBuffers).toBeLessThan(48 * MB);
    expect(after.rss - before.rss).toBeLessThan(96 * MB);
  }, 120_000);

  it('CP-3997 los nombres escritos con #xx, los abreviados y el diccionario sin filtro declarado no escapan del tope', async () => {
    const escaped = await decompressionBombPdf(8 * MB, '/Filter /Fl#61teDecode');
    await expect(assertDecodedWithinBudget(escaped, 2 * MB)).rejects.toBeInstanceOf(DecodedBudgetExceededError);
    const abbreviated = await decompressionBombPdf(8 * MB, '/Filter [/Fl]');
    await expect(assertDecodedWithinBudget(abbreviated, 2 * MB)).rejects.toBeInstanceOf(DecodedBudgetExceededError);
    const hidden = await decompressionBombPdf(8 * MB, '/Hidden (sin filtro declarado)');
    await expect(assertDecodedWithinBudget(hidden, 2 * MB)).rejects.toBeInstanceOf(DecodedBudgetExceededError);
  }, 60_000);

  it('CP-3998 un PDF normal, o uno que se descomprime justo bajo el tope, pasa', async () => {
    expect(await assertDecodedWithinBudget(plainPdf())).toBeGreaterThanOrEqual(0);
    const underLimit = await decompressionBombPdf(4 * MB);
    expect(await assertDecodedWithinBudget(underLimit, 4 * MB)).toBe(4 * MB);
    await expect(assertDecodedWithinBudget(underLimit, 4 * MB - 1)).rejects.toBeInstanceOf(DecodedBudgetExceededError);
  }, 60_000);

  it('CP-3999 los filtros LZW y RunLength (también abreviados, encadenados o con #xx) se rechazan', async () => {
    for (const entry of ['/Filter /LZWDecode', '/Filter /LZW', '/Filter [/RL]', '/Filter [/ASCII85Decode /RunLengthDecode]', '/Filter /Run#4CengthDecode', '/Filter [/FlateDecode /LZWDecode]']) {
      const pdf = await decompressionBombPdf(MB, entry);
      await expect(assertDecodedWithinBudget(pdf)).rejects.toBeInstanceOf(DecodedBudgetExceededError);
    }
  }, 60_000);
});
